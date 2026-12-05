'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { apiRequest, rupees } from '../../shared/api';
import { useClinicAuth } from '../../shared/auth';
import { parseRupeesToPaise } from '../../shared/ipd-workflows';
import { PortalShell } from '../../shared/PortalShell';
import { StatusPill } from '../../shared/StatusPill';
import type { PharmacyBatch, PharmacyItem } from '../../shared/types';
import { usePortalAction } from '../../shared/useAction';
import {
  isPharmacyOperator,
  istTodayDate,
  MEDICAL_CAPTION,
  MEDICAL_DEFAULT_EMAIL,
  MEDICAL_NAV,
  shortIsoDate,
} from './MedicalNav';

export function InventoryView() {
  const { token, context, moduleEnabled } = useClinicAuth();
  const { busy, error, notice, setError, setNotice, run, getKey, dropKey } = usePortalAction();
  const [items, setItems] = useState<PharmacyItem[]>([]);
  const [batches, setBatches] = useState<PharmacyBatch[]>([]);
  const [sku, setSku] = useState('');
  const [batchNo, setBatchNo] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [mrp, setMrp] = useState('');
  const [purchase, setPurchase] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [newSku, setNewSku] = useState('');
  const [newGeneric, setNewGeneric] = useState('');
  const [newBrand, setNewBrand] = useState('');
  const [newHsn, setNewHsn] = useState('3004');
  const [newTaxRule, setNewTaxRule] = useState('MED_RETAIL_5');
  const [newSchedule, setNewSchedule] = useState<'OTC' | 'H' | 'H1' | 'X'>('OTC');
  const [newReorder, setNewReorder] = useState('10');

  const canReceive = isPharmacyOperator(context?.role);
  const pharmacyEnabled = moduleEnabled('PHARMACY');

  const loadInventory = useCallback(async () => {
    if (!token || !context || !pharmacyEnabled) return;
    const [itemRows, batchRows] = await Promise.all([
      apiRequest<PharmacyItem[]>('/pharmacy/items', token),
      apiRequest<PharmacyBatch[]>('/pharmacy/batches', token),
    ]);
    setItems(itemRows);
    setBatches(batchRows);
    setSku(prev => prev || itemRows[0]?.sku || '');
  }, [token, context, pharmacyEnabled]);

  useEffect(() => {
    if (!token || !context || !pharmacyEnabled) return;
    loadInventory().catch(err => {
      setError(err instanceof Error ? err.message : 'Unable to load pharmacy inventory');
    });
  }, [token, context, pharmacyEnabled, loadInventory, setError]);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token || !canReceive) return;

    void run(async () => {
      if (!sku) throw new Error('Select a pharmacy SKU.');
      const trimmedBatch = batchNo.trim();
      if (!trimmedBatch) throw new Error('Enter a batch number.');
      if (!expiryDate) throw new Error('Select an expiry date.');
      const mrpPaise = parseRupeesToPaise(mrp);
      if (mrpPaise <= 0) throw new Error('MRP must be greater than zero.');
      const purchasePaise = parseRupeesToPaise(purchase);
      const qty = Number(quantity);
      if (!Number.isInteger(qty) || qty <= 0 || qty > 100_000) {
        throw new Error('Enter a whole quantity between 1 and 100000.');
      }

      const body = {
        sku,
        batch_no: trimmedBatch,
        expiry_date: expiryDate,
        mrp_paise: mrpPaise,
        purchase_paise: purchasePaise,
        quantity: qty,
      };
      const idempotencyKey = getKey(body);
      await apiRequest<PharmacyBatch>('/pharmacy/batches', token, { body, idempotencyKey });
      dropKey(body);
      setBatchNo('');
      setExpiryDate('');
      setMrp('');
      setPurchase('');
      setQuantity('1');
      await loadInventory();
      setNotice(`Received ${qty} units into batch ${trimmedBatch} (${sku}).`);
    });
  }

  function handleAddSku(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token || !canReceive) return;
    void run(async () => {
      const body = {
        sku: newSku.trim().toUpperCase(),
        generic_name: newGeneric.trim(),
        brand_name: newBrand.trim(),
        hsn_code: newHsn.trim(),
        tax_rule_code: newTaxRule,
        schedule_class: newSchedule,
        reorder_level: Number(newReorder) || 0,
      };
      const idempotencyKey = getKey({ op: 'sku', ...body });
      const created = await apiRequest<PharmacyItem>('/pharmacy/items', token, { body, idempotencyKey });
      dropKey({ op: 'sku', ...body });
      setNewSku('');
      setNewGeneric('');
      setNewBrand('');
      await loadInventory();
      setSku(created.sku);
      setNotice(`Added pharmacy SKU ${created.sku} (${created.brand_name}).`);
    });
  }

  const itemBrandBySku = new Map(items.map(item => [item.sku, item.brand_name]));
  const today = istTodayDate();
  const sellableBySku = new Map<string, number>();
  for (const b of batches) {
    if (!b.quarantined && shortIsoDate(b.expiry_date) > today) {
      sellableBySku.set(b.sku, (sellableBySku.get(b.sku) ?? 0) + Number(b.qty_on_hand));
    }
  }
  const lowStockSkus = items.filter(item => (sellableBySku.get(item.sku) ?? 0) <= (item.reorder_level ?? 0));

  return (
    <PortalShell
      portal="medical"
      caption={MEDICAL_CAPTION}
      title="Inventory & Receipt"
      subtitle="Record supplier batch receipts in rupees and inspect branch stock levels and expiry status."
      nav={MEDICAL_NAV}
      error={error}
      notice={notice}
      defaultEmail={MEDICAL_DEFAULT_EMAIL}
    >
      {!pharmacyEnabled ? (
        <section className="card">
          <p className="muted">Pharmacy module is disabled for this branch.</p>
        </section>
      ) : (
        <div className="forms-grid">
          <section className="card">
            <div className="card-title">
              <h2>Receive pharmacy stock</h2>
              <span className="pill">RECEIPT</span>
            </div>
            <p className="muted">
              {canReceive
                ? 'Convert MRP and purchase cost from rupees to paise and post to the stock ledger.'
                : 'Stock receipt is restricted to pharmacist or admin roles.'}
            </p>
            <form onSubmit={handleSubmit}>
              <div className="field-row">
                <label>
                  SKU
                  <select
                    name="sku"
                    value={sku}
                    onChange={e => setSku(e.target.value)}
                    disabled={busy || !canReceive}
                    required
                  >
                    {items.length === 0 && <option value="">No active SKUs</option>}
                    {items.map(item => (
                      <option key={item.id} value={item.sku}>
                        {item.sku} — {item.brand_name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Batch number
                  <input
                    name="batch_no"
                    type="text"
                    maxLength={80}
                    placeholder="BATCH-2026-01"
                    value={batchNo}
                    onChange={e => setBatchNo(e.target.value)}
                    disabled={busy || !canReceive}
                    required
                  />
                </label>
              </div>
              <div className="field-row">
                <label>
                  Expiry date
                  <input
                    name="expiry_date"
                    type="date"
                    value={expiryDate}
                    onChange={e => setExpiryDate(e.target.value)}
                    disabled={busy || !canReceive}
                    required
                  />
                </label>
                <label>
                  Quantity
                  <input
                    name="quantity"
                    type="number"
                    min={1}
                    max={100000}
                    step={1}
                    value={quantity}
                    onChange={e => setQuantity(e.target.value)}
                    disabled={busy || !canReceive}
                    required
                  />
                </label>
              </div>
              <div className="field-row">
                <label>
                  MRP (₹)
                  <input
                    name="mrp"
                    type="text"
                    inputMode="decimal"
                    placeholder="125.50"
                    value={mrp}
                    onChange={e => setMrp(e.target.value)}
                    disabled={busy || !canReceive}
                    required
                  />
                </label>
                <label>
                  Purchase rate (₹)
                  <input
                    name="purchase"
                    type="text"
                    inputMode="decimal"
                    placeholder="90.00"
                    value={purchase}
                    onChange={e => setPurchase(e.target.value)}
                    disabled={busy || !canReceive}
                    required
                  />
                </label>
              </div>
              <button type="submit" disabled={busy || !canReceive || !sku}>
                {busy ? 'Receiving…' : 'Receive stock'}
              </button>
            </form>
          </section>

          <section className="card">
            <div className="card-title">
              <h2>Pharmacy batches</h2>
              <span className="pill">{batches.length} BATCHES</span>
            </div>
            <p className="muted">Sorted by SKU and earliest expiry date for FEFO picking.</p>
            {batches.length === 0 ? (
              <p className="empty">No pharmacy batches found at this branch.</p>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>SKU</th>
                      <th>Brand</th>
                      <th>Batch No</th>
                      <th>Expiry</th>
                      <th>MRP</th>
                      <th>On Hand</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {batches.map(batch => {
                      const expiry = shortIsoDate(batch.expiry_date);
                      const status = batch.quarantined
                        ? 'Quarantined'
                        : expiry <= today
                          ? 'Expired'
                          : batch.qty_on_hand > 0
                            ? 'Sellable'
                            : 'Depleted';
                      return (
                        <tr key={batch.id}>
                          <td className="reference">{batch.sku}</td>
                          <td>{itemBrandBySku.get(batch.sku) ?? '—'}</td>
                          <td className="reference">{batch.batch_no}</td>
                          <td>{expiry}</td>
                          <td>{batch.mrp_paise !== undefined ? rupees(batch.mrp_paise) : '—'}</td>
                          <td>{batch.qty_on_hand}</td>
                          <td>
                            <StatusPill value={status} label={status} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="card">
            <div className="card-title">
              <h2>Reorder &amp; stock alerts</h2>
              <span className="pill">{lowStockSkus.length} LOW</span>
            </div>
            {lowStockSkus.length === 0 ? (
              <p className="muted">All active SKUs are above reorder thresholds.</p>
            ) : (
              <ul style={{ margin: 0, paddingLeft: '1.1rem' }}>
                {lowStockSkus.map(item => (
                  <li key={item.id}>
                    <strong>{item.sku}</strong> ({item.brand_name}): {sellableBySku.get(item.sku) ?? 0} sellable (reorder level {item.reorder_level ?? 0})
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="card">
            <div className="card-title">
              <h2>Add pharmacy SKU</h2>
              <span className="pill">CATALOG</span>
            </div>
            <form onSubmit={handleAddSku}>
              <div className="field-row">
                <label>
                  SKU code
                  <input value={newSku} onChange={e => setNewSku(e.target.value)} placeholder="SYN-AZITH-500" disabled={busy || !canReceive} required />
                </label>
                <label>
                  Generic name
                  <input value={newGeneric} onChange={e => setNewGeneric(e.target.value)} placeholder="Azithromycin" disabled={busy || !canReceive} required />
                </label>
              </div>
              <div className="field-row">
                <label>
                  Brand name
                  <input value={newBrand} onChange={e => setNewBrand(e.target.value)} placeholder="Azithral 500" disabled={busy || !canReceive} required />
                </label>
                <label>
                  HSN code
                  <input value={newHsn} onChange={e => setNewHsn(e.target.value)} disabled={busy || !canReceive} required />
                </label>
              </div>
              <div className="field-row">
                <label>
                  Tax rule
                  <select value={newTaxRule} onChange={e => setNewTaxRule(e.target.value)} disabled={busy || !canReceive}>
                    <option value="MED_RETAIL_5">MED_RETAIL_5 (5% GST)</option>
                    <option value="MED_LIFE_SAVING_0">MED_LIFE_SAVING_0 (0% GST)</option>
                  </select>
                </label>
                <label>
                  Schedule class
                  <select value={newSchedule} onChange={e => setNewSchedule(e.target.value as 'OTC' | 'H' | 'H1' | 'X')} disabled={busy || !canReceive}>
                    <option value="OTC">OTC</option>
                    <option value="H">Schedule H</option>
                    <option value="H1">Schedule H1</option>
                    <option value="X">Schedule X</option>
                  </select>
                </label>
                <label>
                  Reorder level
                  <input type="number" min={0} value={newReorder} onChange={e => setNewReorder(e.target.value)} disabled={busy || !canReceive} />
                </label>
              </div>
              <button type="submit" disabled={busy || !canReceive}>
                Add SKU to catalog
              </button>
            </form>
          </section>
        </div>
      )}
    </PortalShell>
  );
}
