import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { seed } from '../src/seed.js';
import { safetyWarnings } from '../src/services/safety.js';
import { today, addDays } from '../src/util.js';

process.env.NODE_ENV = 'test';
let server, base, db;
const tk = {};
const call = async (method, path, { token, body } = {}) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const t = await res.text();
  let data; try { data = JSON.parse(t); } catch { data = t; }
  return { status: res.status, data };
};
const login = async (email) => (await call('POST', '/api/auth/login', { body: { email, password: 'demo1234' } })).data.token;
const pid = (name) => db.get('SELECT id FROM products WHERE name = ?', name).id;

before(async () => {
  db = openDb(':memory:');
  seed(db, { days: 20, quiet: true });
  server = createApp(db, { serveClient: false }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  tk.owner1 = await login('owner1@demo.firstmeds.ug');
  tk.cashier1 = await login('cashier1@demo.firstmeds.ug');
  tk.admin = await login('admin@firstmeds.ug');
});
after(() => { server.close(); db.close(); });

test('safety rules: allergy, pregnancy and age', () => {
  const amox = { product_id: 1, name: 'Amoxicillin', generic_name: 'Amoxicillin', form: 'capsule' };
  const cipro = { product_id: 2, name: 'Ciprofloxacin', generic_name: 'Ciprofloxacin', form: 'tablet' };
  const septrin = { product_id: 3, name: 'Cotrimoxazole', generic_name: 'Sulfamethoxazole + Trimethoprim', form: 'tablet' };
  assert.equal(safetyWarnings({ allergies: 'Penicillin' }, [amox]).length, 1);
  assert.equal(safetyWarnings({ allergies: 'Sulfa' }, [septrin, amox]).length, 1);
  assert.equal(safetyWarnings({ conditions: 'Pregnant' }, [cipro])[0].level, 'danger');
  assert.equal(safetyWarnings({ dob: addDays(today(), -365 * 6) }, [cipro]).length, 1);
  assert.equal(safetyWarnings({ allergies: null, conditions: 'Hypertension', dob: '1970-01-01' }, [amox, cipro]).length, 0);
  assert.deepEqual(safetyWarnings(null, [amox]), []);
});

test('patient clinical profile saves and validates', async () => {
  const r = await call('POST', '/api/patients', { token: tk.cashier1, body: {
    name: 'Clinical Test', phone: '0772 333444', sex: 'F', dob: '1994-03-01', conditions: ['Pregnant', 'Asthma', 'Asthma'],
    due_date: addDays(today(), 90), allergies: 'Penicillin, Sulfa', weight_kg: 64.5, next_of_kin: 'John Test', next_of_kin_phone: '0701 222333', notes: 'Prefers Luganda',
  } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.conditions, 'Pregnant, Asthma');
  assert.equal(r.data.allergies, 'Penicillin, Sulfa');
  assert.equal(r.data.next_of_kin_phone, '+256701222333');
  assert.equal(r.data.weight_kg, 64.5);
  assert.equal((await call('POST', '/api/patients', { token: tk.cashier1, body: { name: 'X', weight_kg: 900 } })).status, 400);
  // Due date is dropped when the patient is no longer pregnant.
  const u = await call('PUT', `/api/patients/${r.data.id}`, { token: tk.cashier1, body: { ...r.data, conditions: 'Asthma' } });
  assert.equal(u.data.due_date, null);
});

test('sales to a patient with an allergy need the pharmacist to confirm the safety check', async () => {
  const p = (await call('POST', '/api/patients', { token: tk.owner1, body: { name: 'Allergic Patient', allergies: 'Penicillin' } })).data;
  const body = { patient_id: p.id, items: [{ product_id: pid('Amoxicillin'), quantity: 1 }], prescription: { prescriber_name: 'Dr T', rx_date: today() } };
  await call('POST', '/api/inventory/receive', { token: tk.owner1, body: { product_id: pid('Amoxicillin'), quantity: 20, batch_no: 'T-AMX', expiry_date: addDays(today(), 300) } });
  const q = await call('POST', '/api/sales/quote', { token: tk.owner1, body });
  assert.equal(q.data.warnings.length, 1);
  const blocked = await call('POST', '/api/sales', { token: tk.owner1, body });
  assert.equal(blocked.status, 400);
  assert.equal(blocked.data.details.code, 'SAFETY_CHECK');
  const ok = await call('POST', '/api/sales', { token: tk.owner1, body: { ...body, safety_ack: true } });
  assert.equal(ok.status, 201);
  assert.match(ok.data.safety_override, /Penicillin/);
});

test('vitals are recorded and shown with current medicines and refill punctuality', async () => {
  const p = db.get("SELECT id FROM patients WHERE pharmacy_id = 1 AND conditions LIKE '%Hypertension%' LIMIT 1");
  assert.equal((await call('POST', `/api/patients/${p.id}/vitals`, { token: tk.cashier1, body: { bp_systolic: 140 } })).status, 400);
  assert.equal((await call('POST', `/api/patients/${p.id}/vitals`, { token: tk.cashier1, body: {} })).status, 400);
  const v = await call('POST', `/api/patients/${p.id}/vitals`, { token: tk.cashier1, body: { bp_systolic: 132, bp_diastolic: 84, weight_kg: 71 } });
  assert.equal(v.status, 201);
  const d = await call('GET', `/api/patients/${p.id}`, { token: tk.cashier1 });
  assert.equal(d.data.vitals[0].bp_systolic, 132);
  assert.equal(d.data.weight_kg, 71);
  assert.ok(Array.isArray(d.data.medicines));
  assert.ok(d.data.medicines.every((m) => ['ok', 'due', 'overdue'].includes(m.status)));
  // Other pharmacies cannot read or write this patient's vitals.
  const other = await login('owner3@demo.firstmeds.ug');
  assert.equal((await call('POST', `/api/patients/${p.id}/vitals`, { token: other, body: { weight_kg: 70 } })).status, 403);
});

test('demo data seeds clinical profiles that match the programmes', () => {
  const htnOnMetformin = db.get(`SELECT COUNT(*) n FROM sales s JOIN sale_items si ON si.sale_id = s.id JOIN products p ON p.id = si.product_id
    JOIN patients pt ON pt.id = s.patient_id WHERE p.name = 'Metformin' AND COALESCE(pt.conditions,'') NOT LIKE '%Diabetes%'`).n;
  assert.equal(htnOnMetformin, 0);
  const pregnantInMama = db.get(`SELECT COUNT(*) n FROM enrollments e JOIN programs pr ON pr.id = e.program_id JOIN patients pt ON pt.id = e.patient_id
    WHERE pr.code = 'MAMA' AND COALESCE(pt.conditions,'') NOT LIKE '%Pregnant%'`).n;
  assert.equal(pregnantInMama, 0);
  assert.ok(db.get('SELECT COUNT(*) n FROM patient_vitals').n > 0);
});

test('HQ can reset the demo; staff cannot', async () => {
  assert.equal((await call('POST', '/api/admin/demo/reset', { token: tk.owner1, body: { confirm: 'RESET' } })).status, 403);
  assert.equal((await call('POST', '/api/admin/demo/reset', { token: tk.admin, body: {} })).status, 400);
  db.run("INSERT INTO contact_messages (name, message) VALUES ('Leftover', 'should disappear')");
  const r = await call('POST', '/api/admin/demo/reset', { token: tk.admin, body: { confirm: 'RESET' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.facilities, 10);
  assert.equal(db.get("SELECT COUNT(*) n FROM contact_messages WHERE name = 'Leftover'").n, 0);
  assert.equal((await call('GET', '/api/auth/me', { token: tk.admin })).status, 200);
  assert.equal((await call('GET', '/api/public/config')).data.demo, true);
});
