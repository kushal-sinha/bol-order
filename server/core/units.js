// Converts "8 kilo" of a product sold in 1 L and 5 L packs into a pack plan
// (5 L x1 + 1 L x3), and records every assumption as a visible flag.

const MASS = { kg: 1000, g: 1 };
const VOLUME = { l: 1000, ml: 1 };

export function formatAmount(amount, unit) {
  const trim = (n) => String(Math.round(n * 100) / 100);
  if (unit === 'g') return amount >= 1000 ? `${trim(amount / 1000)} kg` : `${trim(amount)} g`;
  if (unit === 'ml') return amount >= 1000 ? `${trim(amount / 1000)} L` : `${trim(amount)} ml`;
  return `${trim(amount)} ${amount === 1 ? 'pc' : 'pcs'}`;
}

const flag = (code, customer, owner) => ({ code, customer, owner });

/** Finds the pack combination that covers `target` with the least overage, then the fewest packs. */
export function bestPackCombo(target, variants) {
  const sizes = [...variants].sort((a, b) => b.size - a.size);
  let best = null;
  const walk = (idx, remaining, chosen, count) => {
    if (remaining <= 0 || idx === sizes.length) {
      if (remaining > 0) return;
      const overage = -remaining;
      if (!best || overage < best.overage || (overage === best.overage && count < best.count)) {
        best = { overage, count, chosen: chosen.filter((c) => c.count > 0) };
      }
      return;
    }
    const v = sizes[idx];
    const max = Math.ceil(remaining / v.size);
    for (let n = max; n >= 0; n--) {
      if (idx === sizes.length - 1 && n * v.size < remaining) break;
      walk(idx + 1, remaining - n * v.size, [...chosen, { variant: v, count: n }], count + n);
    }
  };
  walk(0, target, [], 0);
  return best;
}

/**
 * Plans how to fulfil a requested quantity of a product.
 * @param product catalogue product
 * @param seg { qty, unit } from the parser (unit: kg|g|l|ml|pack|pc|dozen|null)
 */
export function planLine(product, seg) {
  const flags = [];
  const variants = product.variants.filter((v) => v.inStock !== false);
  const pool = variants.length ? variants : product.variants;
  const def = pool.find((v) => v.default) || pool[0];
  const base = def.unit; // g | ml | pc
  let qty = seg.qty;
  if (qty === null || qty === undefined) {
    qty = 1;
    flags.push(flag('qty_assumed', 'quantity nahi bataya, 1 maana', 'Quantity not said: assumed 1'));
  }

  let amount = null; // in base units
  let packMode = false;
  const unit = seg.unit;
  if (unit && (MASS[unit] || VOLUME[unit])) {
    const isMass = Boolean(MASS[unit]);
    amount = qty * (MASS[unit] || VOLUME[unit]);
    if (base === 'pc') { packMode = true; amount = null; flags.push(flag('unit_mismatch', `${product.name} piece mein milta hai`, `Said ${qty} ${unit}, sold per piece`)); }
    else if ((isMass && base === 'ml') || (!isMass && base === 'g')) {
      const said = `${qty} ${isMass ? 'kilo' : 'litre'}`;
      const meant = `${qty} ${isMass ? 'litre' : 'kilo'}`;
      if (unit === 'g' || unit === 'ml') flags.push(flag('unit_converted', `${qty} ${unit} ko ${qty} ${base} maana`, `Unit converted: ${qty} ${unit} → ${qty} ${base}`));
      else flags.push(flag('unit_converted', `${said} ko ${meant} maana`, `Unit converted: ${said} → ${meant}`));
    }
  } else if (unit === 'dozen') {
    if (base === 'pc') amount = qty * 12;
    else { packMode = true; qty *= 12; }
  } else if (unit === 'pc') {
    if (base === 'pc') amount = qty; else packMode = true;
  } else {
    if (base === 'pc') amount = qty;
    else packMode = true;
  }

  let packs = [];
  if (packMode) {
    const count = Math.max(1, Math.ceil(qty));
    if (def.loose) {
      amount = count * def.size;
      if (unit !== 'pack') flags.push(flag('loose_assumed', `${count} ko ${formatAmount(amount, base)} maana`, `No unit said: assumed ${formatAmount(amount, base)}`));
    } else {
      packs = [{ variant: def, count }];
      if (pool.length > 1 && (unit === 'pack' || !unit)) {
        flags.push(flag('pack_assumed', `"${qty} packet" = ${formatAmount(def.size, base)} maana`, `"${qty} packet" = ${formatAmount(def.size, base)} assumed`));
      }
    }
  }

  if (!packs.length) {
    if (def.loose) {
      packs = [{ variant: def, count: 1, amount }];
    } else {
      const combo = bestPackCombo(amount, pool);
      packs = combo ? combo.chosen : [{ variant: def, count: Math.ceil(amount / def.size) }];
      if (combo && combo.overage > 0) {
        flags.push(flag('rounded_up', `${formatAmount(amount, base)} ke liye ${formatAmount(amount + combo.overage, base)} diya`, `Rounded up: ${formatAmount(amount, base)} → ${formatAmount(amount + combo.overage, base)}`));
      }
    }
  }

  const lines = packs.map((p) => {
    if (p.variant.loose) {
      const total = Math.round((p.variant.price * p.amount) / p.variant.size);
      return { sku: p.variant.sku, size: p.amount, unit: base, count: 1, unitPrice: p.variant.price, total, loose: true, label: formatAmount(p.amount, base) };
    }
    return { sku: p.variant.sku, size: p.variant.size, unit: base, count: p.count, unitPrice: p.variant.price, total: p.variant.price * p.count, label: `${formatAmount(p.variant.size, base)} ×${p.count}` };
  });
  const total = lines.reduce((s, l) => s + l.total, 0);
  const totalAmount = lines.reduce((s, l) => s + (l.loose ? l.size : l.size * l.count), 0);

  if ((base !== 'pc' && totalAmount > 25000) || (base === 'pc' && totalAmount > 120) || total > 5000) {
    flags.push(flag('unusual_qty', 'itni quantity pakki hai na?', `Unusual quantity: ${formatAmount(totalAmount, base)}`));
  }
  const describe = base === 'pc' ? formatAmount(totalAmount, base) : lines.map((l) => l.label).join(' + ');
  return { packs: lines, total, amount: totalAmount, baseUnit: base, describe, flags };
}
