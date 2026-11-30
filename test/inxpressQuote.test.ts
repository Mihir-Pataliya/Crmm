import { describe, it, expect } from "vitest";
import {
  parseInxpressItems,
  InxpressClient,
  normalizeInxpressPackageType,
  normalizeInxpressDimensions
} from "../server/integrations/inxpressQuote.js";

describe("InXpress WebshipX Integration", () => {
  describe("normalizeInxpressDimensions", () => {
    it("should preserve dimensions entered in cm", () => {
      const dim = normalizeInxpressDimensions({ length: 30, width: 30, height: 30 });
      expect(dim).toEqual({ length: 30, width: 30, height: 30 });
    });

    it("should preserve pallet and large dimensions in cm without scaling", () => {
      const palletDim = normalizeInxpressDimensions({ length: 120, width: 120, height: 150 });
      expect(palletDim).toEqual({ length: 120, width: 120, height: 150 });

      const largeDim = normalizeInxpressDimensions({ length: 350, width: 100, height: 120 });
      expect(largeDim).toEqual({ length: 350, width: 100, height: 120 });
    });
  });

  describe("normalizeInxpressPackageType", () => {
    it("should map domestic and carrier-specific packages to valid universal InXpress types", () => {
      expect(normalizeInxpressPackageType("Carton")).toBe("Carton");
      expect(normalizeInxpressPackageType("Box")).toBe("Carton");
      expect(normalizeInxpressPackageType("Standard Pallet")).toBe("Pallet");
      expect(normalizeInxpressPackageType("Heavy Skid")).toBe("Skid");
      expect(normalizeInxpressPackageType("Wooden Crate")).toBe("Case");
      expect(normalizeInxpressPackageType("DHL Flyer")).toBe("Satchel");
      expect(normalizeInxpressPackageType("FedEx Pak")).toBe("Satchel");
      expect(normalizeInxpressPackageType("DHL Express Envelope")).toBe("Envelope");
      expect(normalizeInxpressPackageType("FedEx Envelope")).toBe("Envelope");
      expect(normalizeInxpressPackageType("Steel Drum")).toBe("Customer packaging");
      expect(normalizeInxpressPackageType("Carpet Roll")).toBe("Roll");
      expect(normalizeInxpressPackageType("Poster Tube")).toBe("Tube");
    });
  });

  describe("parseInxpressItems", () => {
    it("should parse single item from flat row fields with exact dimensions and weight", () => {
      const row = {
        Length_CM: 30,
        Width_CM: 20,
        Height_CM: 10,
        Weight_KG: 5,
        Package_Type: "Carton",
        Quantity: 2
      };

      const items = parseInxpressItems(row);
      expect(items).toHaveLength(1);
      expect(items[0].dimensions).toEqual({
        length: "30",
        width: "20",
        height: "10"
      });
      expect(items[0].weight).toBe("5");
      expect(items[0].packageType).toBe("Carton");
      expect(items[0].numberOfUnits).toBe(2);
      expect(items[0].measurementType).toBe("METRIC");
    });

    it("should normalize package types to InXpress accepted enums", () => {
      const palletRow = { Package_Type: "Standard Pallet", Weight_KG: 300 };
      const skidRow = { Package_Type: "Heavy Skid", Weight_KG: 450 };
      const satchelRow = { Package_Type: "Express Satchel", Weight_KG: 1 };
      const crateRow = { Package_Type: "Wooden Crate", Weight_KG: 50 };

      expect(parseInxpressItems(palletRow)[0].packageType).toBe("Pallet");
      expect(parseInxpressItems(skidRow)[0].packageType).toBe("Skid");
      expect(parseInxpressItems(satchelRow)[0].packageType).toBe("Satchel");
      expect(parseInxpressItems(crateRow)[0].packageType).toBe("Case");
      expect(parseInxpressItems({ Package_Type: "Envelope" })[0].packageType).toBe("Envelope");
      expect(parseInxpressItems({ Package_Type: "DHL Express Envelope" })[0].packageType).toBe("Envelope");
      expect(parseInxpressItems({ Package_Type: "FedEx Pak" })[0].packageType).toBe("Satchel");
      expect(parseInxpressItems({ Package_Type: "Steel Drum" })[0].packageType).toBe("Customer packaging");
      expect(parseInxpressItems({ Package_Type: "Customer packaging" })[0].packageType).toBe("Customer packaging");
      expect(parseInxpressItems({ Package_Type: "Carpet Roll" })[0].packageType).toBe("Roll");
      expect(parseInxpressItems({ Package_Type: "Poster Tube" })[0].packageType).toBe("Tube");
    });

    it("should parse multiple items from JSON string", () => {
      const row = {
        Items: JSON.stringify([
          { length: 40, width: 30, height: 20, weight: 10, packageType: "Carton", quantity: 3 },
          { length: 120, width: 120, height: 100, weight: 250, packageType: "Pallet", quantity: 1 }
        ])
      };

      const items = parseInxpressItems(row);
      expect(items).toHaveLength(2);
      expect(items[0].numberOfUnits).toBe(3);
      expect(items[0].packageType).toBe("Carton");
      expect(items[1].numberOfUnits).toBe(1);
      expect(items[1].packageType).toBe("Pallet");
    });

    it("should parse CRM _items array format with Qty and capital dimensions", () => {
      const row = {
        _items: [
          { Qty: 2, Weight: 40, Length: 117, Width: 117, Height: 117, Type: "Carton" }
        ]
      };

      const items = parseInxpressItems(row);
      expect(items).toHaveLength(1);
      expect(items[0].numberOfUnits).toBe(2);
      expect(items[0].weight).toBe("40");
      expect(items[0].dimensions).toEqual({
        length: "117",
        width: "117",
        height: "117"
      });
      expect(items[0].packageType).toBe("Carton");
    });
  });

  describe("InxpressClient buildPayload", () => {
    it("should construct valid WebshipX v3 quote payload with accessorials", () => {
      const client = new InxpressClient({ username: "test", password: "pwd" });
      const row = {
        Sender_City: "Mernda",
        Sender_State: "VIC",
        Sender_Postcode: "3754",
        Receiver_City: "Sydney",
        Receiver_State: "NSW",
        Receiver_Postcode: "2000",
        Package_Type: "Carton",
        Length_CM: 20,
        Width_CM: 20,
        Height_CM: 20,
        Weight_KG: 2,
        Delivery_Unloading: "Tailgate",
        Delivery_Address_Type: "Residential",
        Pickup_Address_Type: "Commercial",
        Stackable: "Yes"
      };

      const mockServices = [
        { name: "TNT Express", code: "AUC_3_S_18", carrierCode: "AUC_3", contentType: ["PACKAGE"] }
      ];

      const payload = client.buildPayload(row, mockServices);
      expect(payload.originCity).toBe("Mernda");
      expect(payload.originState).toBe("VIC");
      expect(payload.originAddressCode).toBe("3754");
      expect(payload.destinationCity).toBe("Sydney");
      expect(payload.destinationState).toBe("NSW");
      expect(payload.destinationAddressCode).toBe("2000");
      expect(payload.shipmentMode).toBe("BOTH");
      expect(payload.serviceTypes).toEqual(["LTL"]);
      expect(payload.isQuoteRequest).toBe(true);
      expect(payload.stackType).toBe("SINGLE");
      expect(payload.serviceCodes).toEqual(mockServices);
      expect(payload.items).toHaveLength(1);
      expect(payload.accessorials).toContain("HYDRAUL");
      expect(payload.accessorials).toContain("RESIDENTIAL");
    });

    it("should return error if postcodes are missing", async () => {
      const client = new InxpressClient({ username: "test", password: "pwd" });
      client.login = async () => "fake-jwt";
      client.getServiceCodes = async () => [];

      const res = await client.quote({ Sender_City: "Mernda" });
      expect(res.status).toBe("error");
      expect(res.portal).toBe("INXPRESS");
      expect(res.message).toContain("postcodes are required");
    });

    it("should reject quotes with missing or zero dimensions without generating fake data", async () => {
      const client = new InxpressClient({ username: "test", password: "pwd" });
      client.login = async () => "fake-jwt";
      client.getServiceCodes = async () => [];

      const res = await client.quote({
        Pickup_Postcode: "3000",
        Delivery_Postcode: "4000"
      });
      expect(res.status).toBe("error");
      expect(res.portal).toBe("INXPRESS");
      expect(res.message).toContain("Valid item weight");
      expect(res.quotes).toHaveLength(0);
    });
  });
});

