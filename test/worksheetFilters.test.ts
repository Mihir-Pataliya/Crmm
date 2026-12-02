import { describe, expect, it } from "vitest";
import {
  countWorksThisMonth,
  EMPTY_WORKSHEET_FILTERS,
  filterWorksheetRecords,
  getWorksheetDateRange,
} from "../src/lib/worksheetFilters";

const records = [
  {
    id: "1",
    employeeName: "Employee A",
    TaskName: "Monthly report",
    WorkDate: "2026-12-01",
    VerifyStatus: "Pending",
  },
  {
    id: "2",
    employeeName: "Employee A",
    TaskName: "Client call",
    WorkDate: "2026-12-15",
    VerifyStatus: "Verified",
  },
  {
    id: "3",
    employeeName: "Employee B",
    TaskName: "Monthly report",
    WorkDate: "2026-11-30",
    VerifyStatus: "Pending",
  },
  {
    id: "4",
    employeeName: "Employee A",
    TaskName: "Monthly report",
    WorkDate: "2026-12-31",
    VerifyStatus: "Pending",
  },
];

describe("worksheet filters", () => {
  it("combines employee, date, status, and search conditions with AND", () => {
    const filtered = filterWorksheetRecords(records, {
      isAdmin: true,
      search: "report",
      todayKey: "2026-12-02",
      filters: {
        ...EMPTY_WORKSHEET_FILTERS,
        employeeName: "Employee A",
        datePreset: "thisMonth",
        verifyStatus: "Pending",
      },
    });

    expect(filtered.map((work) => work.id)).toEqual(["1", "4"]);
  });

  it("allows search to match an admin's employee name or task title", () => {
    const byName = filterWorksheetRecords(records, {
      isAdmin: true,
      search: "employee b",
      todayKey: "2026-12-02",
      filters: EMPTY_WORKSHEET_FILTERS,
    });
    const byTask = filterWorksheetRecords(records, {
      isAdmin: true,
      search: "client call",
      todayKey: "2026-12-02",
      filters: EMPTY_WORKSHEET_FILTERS,
    });

    expect(byName.map((work) => work.id)).toEqual(["3"]);
    expect(byTask.map((work) => work.id)).toEqual(["2"]);
  });

  it("restores all role-authorized records when filters are reset", () => {
    const filtered = filterWorksheetRecords(records, {
      isAdmin: true,
      search: "",
      todayKey: "2026-12-02",
      filters: EMPTY_WORKSHEET_FILTERS,
    });

    expect(filtered).toHaveLength(records.length);
  });

  it("uses inclusive local calendar date ranges", () => {
    expect(
      getWorksheetDateRange({ datePreset: "last7" }, "2026-03-03")
    ).toEqual({ start: "2026-02-25", end: "2026-03-03" });
    expect(
      getWorksheetDateRange({ datePreset: "thisMonth" }, "2024-02-10")
    ).toEqual({ start: "2024-02-01", end: "2024-02-29" });
  });

  it("counts this month's entries from the unfiltered records", () => {
    expect(countWorksThisMonth(records, "2026-12-02")).toBe(3);
    expect(countWorksThisMonth(records, "2027-01-02")).toBe(0);
  });
});
