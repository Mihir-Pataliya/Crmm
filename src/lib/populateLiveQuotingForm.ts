import type { LiveQuoteSearchRecord } from '../services/liveQuoteSearchHistory';

function setNativeControlValue(
  element: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement,
  value: string
) {
  const proto =
    element instanceof HTMLSelectElement
      ? HTMLSelectElement.prototype
      : element instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;

  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
  if (descriptor?.set) {
    descriptor.set.call(element, value);
  } else {
    element.value = value;
  }

  element.dispatchEvent(new Event('input', { bubbles: true }));
  element.dispatchEvent(new Event('change', { bubbles: true }));
}

function getControlDescriptor(el: HTMLElement): string {
  const parts: string[] = [];
  if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) {
    if (el.name) parts.push(el.name);
    if ('placeholder' in el && el.placeholder) parts.push(el.placeholder);
    const aria = el.getAttribute('aria-label');
    if (aria) parts.push(aria);
  }
  const label = el.closest('label');
  if (label?.textContent) parts.push(label.textContent);
  const prev = el.previousElementSibling;
  if (prev?.textContent) parts.push(prev.textContent);
  return parts.join(' ').toLowerCase();
}

function findMatchingOptionValue(select: HTMLSelectElement, target: string): string | null {
  const clean = target.trim().toLowerCase();
  if (!clean) return null;
  for (const option of Array.from(select.options)) {
    if (option.value.trim().toLowerCase() === clean || option.text.trim().toLowerCase() === clean) {
      return option.value;
    }
  }
  for (const option of Array.from(select.options)) {
    if (option.text.trim().toLowerCase().includes(clean) || option.value.trim().toLowerCase().includes(clean)) {
      return option.value;
    }
  }
  return null;
}

function waitTick(ms = 60): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function populateAndSubmitLiveQuotingForm(
  container: HTMLElement,
  record: LiveQuoteSearchRecord
): Promise<boolean> {
  const form = container.querySelector('form') || container;

  // Ensure enough item rows exist if the historical search had multiple items
  const desiredItems = record.items?.length || 0;
  if (desiredItems > 1) {
    const addButtons = Array.from(form.querySelectorAll('button')).filter((btn) =>
      /add\s*(item|row|package|line)|^\+$/i.test((btn.textContent || '').trim())
    );
    const addItemBtn = addButtons[0];
    if (addItemBtn) {
      for (let i = 1; i < desiredItems; i += 1) {
        addItemBtn.click();
        await waitTick(40);
      }
    }
  }

  await waitTick(60);

  const controls = Array.from(
    form.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]), select')
  );

  const suburbInputs: HTMLInputElement[] = [];
  const postcodeInputs: HTMLInputElement[] = [];
  const stateSelects: HTMLSelectElement[] = [];
  const addressTypeSelects: HTMLSelectElement[] = [];

  const qtyInputs: HTMLInputElement[] = [];
  const typeSelects: HTMLSelectElement[] = [];
  const weightInputs: HTMLInputElement[] = [];
  const lengthInputs: HTMLInputElement[] = [];
  const widthInputs: HTMLInputElement[] = [];
  const heightInputs: HTMLInputElement[] = [];

  for (const ctrl of controls) {
    const desc = getControlDescriptor(ctrl);

    if (ctrl instanceof HTMLInputElement) {
      if (/suburb|city/.test(desc)) {
        suburbInputs.push(ctrl);
      } else if (/postcode|zip|pcode/.test(desc)) {
        postcodeInputs.push(ctrl);
      } else if (/qty|quantity/.test(desc)) {
        qtyInputs.push(ctrl);
      } else if (/weight|kg/.test(desc)) {
        weightInputs.push(ctrl);
      } else if (/length|\bl\b/.test(desc)) {
        lengthInputs.push(ctrl);
      } else if (/width|\bw\b/.test(desc)) {
        widthInputs.push(ctrl);
      } else if (/height|\bh\b/.test(desc)) {
        heightInputs.push(ctrl);
      }
    } else if (ctrl instanceof HTMLSelectElement) {
      const optionTexts = Array.from(ctrl.options).map((o) => o.text.trim().toLowerCase());
      if (/state/.test(desc) || (optionTexts.includes('vic') && optionTexts.includes('nsw'))) {
        stateSelects.push(ctrl);
      } else if (/type|package/.test(desc) && optionTexts.some((t) => t === 'carton' || t === 'pallet')) {
        typeSelects.push(ctrl);
      } else if (/address|residential|commercial/.test(desc) || (optionTexts.includes('commercial') && optionTexts.includes('residential'))) {
        addressTypeSelects.push(ctrl);
      }
    }
  }

  // Populate Pickup (index 0) and Delivery (index 1)
  if (suburbInputs[0] && record.pickup.suburb) setNativeControlValue(suburbInputs[0], record.pickup.suburb);
  if (suburbInputs[1] && record.delivery.suburb) setNativeControlValue(suburbInputs[1], record.delivery.suburb);

  if (postcodeInputs[0] && record.pickup.postcode) setNativeControlValue(postcodeInputs[0], record.pickup.postcode);
  if (postcodeInputs[1] && record.delivery.postcode) setNativeControlValue(postcodeInputs[1], record.delivery.postcode);

  if (stateSelects[0] && record.pickup.state) {
    const match = findMatchingOptionValue(stateSelects[0], record.pickup.state);
    if (match !== null) setNativeControlValue(stateSelects[0], match);
  }
  if (stateSelects[1] && record.delivery.state) {
    const match = findMatchingOptionValue(stateSelects[1], record.delivery.state);
    if (match !== null) setNativeControlValue(stateSelects[1], match);
  }

  if (addressTypeSelects[0] && record.pickup.addressType) {
    const match = findMatchingOptionValue(addressTypeSelects[0], record.pickup.addressType);
    if (match !== null) setNativeControlValue(addressTypeSelects[0], match);
  }
  if (addressTypeSelects[1] && record.delivery.addressType) {
    const match = findMatchingOptionValue(addressTypeSelects[1], record.delivery.addressType);
    if (match !== null) setNativeControlValue(addressTypeSelects[1], match);
  }

  // Populate Items
  (record.items || []).forEach((item, idx) => {
    if (qtyInputs[idx]) setNativeControlValue(qtyInputs[idx], String(item.qty || 1));
    if (typeSelects[idx] && item.type) {
      const match = findMatchingOptionValue(typeSelects[idx], item.type);
      if (match !== null) setNativeControlValue(typeSelects[idx], match);
    }
    if (weightInputs[idx]) setNativeControlValue(weightInputs[idx], String(item.weight ?? 0));
    if (lengthInputs[idx]) setNativeControlValue(lengthInputs[idx], String(item.length ?? 0));
    if (widthInputs[idx]) setNativeControlValue(widthInputs[idx], String(item.width ?? 0));
    if (heightInputs[idx]) setNativeControlValue(heightInputs[idx], String(item.height ?? 0));
  });

  await waitTick(80);

  // Trigger the existing Get Live Quotes button / form submission
  const submitBtn =
    form.querySelector<HTMLButtonElement>('button[type="submit"]') ||
    Array.from(form.querySelectorAll<HTMLButtonElement>('button')).find((btn) =>
      /get\s*live\s*quotes|search\s*quotes/i.test((btn.textContent || '').trim())
    );

  if (submitBtn && !submitBtn.disabled) {
    submitBtn.click();
    return true;
  }

  if (form instanceof HTMLFormElement) {
    form.requestSubmit();
    return true;
  }

  return false;
}
