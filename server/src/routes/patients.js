import { Router } from 'express';
import { pharmacyScope } from '../auth.js';
import { str, bad, notFound, forbidden, conflict, normalizePhone, isDate, bool, EAT, today, addDays } from '../util.js';
import { parseList } from '../services/safety.js';

export default function patientRoutes(db) {
  const r = Router();

  const fields = (b) => {
    const phone = b.phone ? normalizePhone(b.phone) : null;
    if (b.phone && !phone) throw bad('Enter a valid Ugandan phone number, e.g. 0772 123456');
    const sex = b.sex === 'F' || b.sex === 'M' ? b.sex : null;
    const dob = b.dob ? String(b.dob) : null;
    if (dob && !isDate(dob)) throw bad('Date of birth must be YYYY-MM-DD');
    const list = (v) => {
      const arr = Array.isArray(v) ? v : parseList(v);
      const clean = [...new Set(arr.map((x) => String(x).trim().slice(0, 60)).filter(Boolean))];
      return clean.length ? clean.join(', ') : null;
    };
    const conditions = list(b.conditions);
    const due = b.due_date ? String(b.due_date) : null;
    if (due && !isDate(due)) throw bad('Expected delivery date must be YYYY-MM-DD');
    const weight = b.weight_kg === undefined || b.weight_kg === null || b.weight_kg === '' ? null : Number(b.weight_kg);
    if (weight !== null && (!Number.isFinite(weight) || weight <= 0 || weight > 300)) throw bad('Weight must be between 0 and 300 kg');
    const kinPhone = b.next_of_kin_phone ? normalizePhone(b.next_of_kin_phone) : null;
    if (b.next_of_kin_phone && !kinPhone) throw bad('Enter a valid Ugandan phone number for the next of kin');
    return [
      str(b, 'name', { max: 120 }), phone, sex, dob, str(b, 'district', { required: false, max: 60 }),
      str(b, 'village', { required: false, max: 120 }), str(b, 'nin', { required: false, max: 20 }),
      b.sms_consent === undefined ? 1 : bool(b.sms_consent),
      list(b.allergies), conditions, conditions && /pregnan/i.test(conditions) ? due : null, weight,
      str(b, 'next_of_kin', { required: false, max: 120 }), kinPhone, str(b, 'notes', { required: false, max: 2000 }),
    ];
  };
  const COLS = 'name, phone, sex, dob, district, village, nin, sms_consent, allergies, conditions, due_date, weight_kg, next_of_kin, next_of_kin_phone, notes';

  const load = (req) => {
    const p = db.get('SELECT * FROM patients WHERE id = ?', Number(req.params.id));
    if (!p) throw notFound('Patient');
    if (req.user.role !== 'admin' && p.pharmacy_id !== req.user.pharmacy_id) throw forbidden();
    return p;
  };

  r.get('/', (req, res) => {
    const ph = pharmacyScope(req, { required: false });
    const q = (req.query.q || '').trim();
    const phone = normalizePhone(q);
    const like = `%${q}%`;
    res.json(db.all(
      `SELECT pt.*,
              (SELECT COUNT(*) FROM sales s WHERE s.patient_id = pt.id AND s.voided = 0) AS visits,
              (SELECT MAX(created_at) FROM sales s WHERE s.patient_id = pt.id AND s.voided = 0) AS last_visit,
              (SELECT GROUP_CONCAT(pr.code) FROM enrollments e JOIN programs pr ON pr.id = e.program_id
                WHERE e.patient_id = pt.id AND e.status = 'active') AS programs
         FROM patients pt
        WHERE (? IS NULL OR pt.pharmacy_id = ?)
          AND (pt.name LIKE ? OR pt.phone LIKE ? OR pt.phone = ? OR pt.nin LIKE ? OR pt.conditions LIKE ?)
        ORDER BY pt.name LIMIT 200`,
      ph, ph, like, like, phone, like, like,
    ));
  });

  r.post('/', (req, res) => {
    const ph = pharmacyScope(req);
    const f = fields(req.body);
    if (f[1] && db.get('SELECT 1 FROM patients WHERE pharmacy_id = ? AND phone = ? AND name = ? COLLATE NOCASE', ph, f[1], f[0])) {
      throw conflict('A patient with this name and phone is already registered');
    }
    const { id } = db.run(`INSERT INTO patients (pharmacy_id, ${COLS}) VALUES (?${',?'.repeat(15)})`, ph, ...f);
    res.status(201).json(db.get('SELECT * FROM patients WHERE id = ?', id));
  });

  r.get('/:id', (req, res) => {
    const p = load(req);
    p.enrollments = db.all(
      `SELECT e.*, pr.name AS program_name, pr.code, pr.discount_percent FROM enrollments e
         JOIN programs pr ON pr.id = e.program_id WHERE e.patient_id = ? ORDER BY e.enrolled_at DESC`,
      p.id,
    );
    p.sales = db.all(
      `SELECT s.id, s.receipt_no, s.created_at, s.total, s.subsidy_total, s.voided, pr.name AS program_name,
              (SELECT GROUP_CONCAT(pd.name || ' ×' || si.quantity, ', ') FROM sale_items si JOIN products pd ON pd.id = si.product_id WHERE si.sale_id = s.id) AS items
         FROM sales s LEFT JOIN programs pr ON pr.id = s.program_id
        WHERE s.patient_id = ? ORDER BY s.created_at DESC LIMIT 100`,
      p.id,
    );
    p.vitals = db.all(
      `SELECT v.*, u.name AS recorded_by_name FROM patient_vitals v LEFT JOIN users u ON u.id = v.recorded_by
        WHERE v.patient_id = ? ORDER BY v.recorded_at DESC, v.id DESC LIMIT 60`,
      p.id,
    );
    // Current medicines: latest purchase of each product that came with a days' supply.
    const t = today();
    p.medicines = db.all(
      `WITH last AS (
          SELECT si.product_id, si.quantity, si.days_supply, s.created_at,
                 date(s.created_at, ${EAT}, '+' || si.days_supply || ' days') AS runs_out,
                 ROW_NUMBER() OVER (PARTITION BY si.product_id ORDER BY s.created_at DESC) AS rn,
                 COUNT(*) OVER (PARTITION BY si.product_id) AS fills
            FROM sale_items si JOIN sales s ON s.id = si.sale_id
           WHERE s.patient_id = ? AND s.voided = 0 AND si.days_supply > 0)
       SELECT l.product_id, l.quantity, l.days_supply, l.created_at AS last_filled, l.runs_out, l.fills, pr.name, pr.strength
         FROM last l JOIN products pr ON pr.id = l.product_id WHERE l.rn = 1 ORDER BY l.runs_out`,
      p.id,
    ).map((m) => ({ ...m, status: m.runs_out < t ? 'overdue' : m.runs_out <= addDays(t, 7) ? 'due' : 'ok' }));
    // Refill punctuality: how often the next fill came no later than 3 days after the previous supply ran out.
    const fills = db.all(
      `SELECT si.product_id, date(s.created_at, ${EAT}) AS day, si.days_supply FROM sale_items si JOIN sales s ON s.id = si.sale_id
        WHERE s.patient_id = ? AND s.voided = 0 AND si.days_supply > 0 ORDER BY si.product_id, s.created_at`,
      p.id,
    );
    let gaps = 0;
    let onTime = 0;
    for (let i = 1; i < fills.length; i++) {
      const a = fills[i - 1];
      const b = fills[i];
      if (a.product_id !== b.product_id) continue;
      gaps++;
      const due = Date.parse(a.day) + a.days_supply * 864e5;
      if (Date.parse(b.day) <= due + 3 * 864e5) onTime++;
    }
    p.adherence = gaps ? { refills: gaps, on_time: onTime, pct: Math.round((onTime / gaps) * 100) } : null;
    res.json(p);
  });

  r.post('/:id/vitals', (req, res) => {
    const p = load(req);
    const b = req.body || {};
    const num = (k, min, max) => {
      if (b[k] === undefined || b[k] === null || b[k] === '') return null;
      const n = Number(b[k]);
      if (!Number.isFinite(n) || n < min || n > max) throw bad(`${k.replace('_', ' ')} must be between ${min} and ${max}`);
      return n;
    };
    const v = {
      sys: num('bp_systolic', 50, 260), dia: num('bp_diastolic', 30, 160), glu: num('glucose_mmol', 1, 40),
      wt: num('weight_kg', 1, 300), temp: num('temperature_c', 30, 45),
      rdt: ['positive', 'negative'].includes(b.malaria_rdt) ? b.malaria_rdt : null,
    };
    if ((v.sys === null) !== (v.dia === null)) throw bad('Enter both blood pressure numbers (e.g. 130 / 85)');
    if (Object.values(v).every((x) => x === null)) throw bad('Enter at least one reading');
    const { id } = db.run(
      `INSERT INTO patient_vitals (patient_id, pharmacy_id, bp_systolic, bp_diastolic, glucose_mmol, weight_kg, temperature_c, malaria_rdt, notes, recorded_by)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      p.id, p.pharmacy_id, v.sys, v.dia, v.glu, v.wt, v.temp, v.rdt, str(b, 'notes', { required: false, max: 500 }), req.user.id,
    );
    if (v.wt !== null) db.run('UPDATE patients SET weight_kg = ? WHERE id = ?', v.wt, p.id);
    res.status(201).json(db.get('SELECT * FROM patient_vitals WHERE id = ?', id));
  });

  r.put('/:id', (req, res) => {
    const p = load(req);
    db.run(`UPDATE patients SET ${COLS.split(', ').map((c) => `${c}=?`).join(', ')} WHERE id = ?`, ...fields(req.body), p.id);
    res.json(db.get('SELECT * FROM patients WHERE id = ?', p.id));
  });

  r.post('/:id/enroll', (req, res) => {
    const p = load(req);
    const program = db.get('SELECT * FROM programs WHERE id = ? AND active = 1', Number(req.body.program_id));
    if (!program) throw notFound('Active program');
    db.run(
      `INSERT INTO enrollments (program_id, patient_id, enrolled_by) VALUES (?,?,?)
       ON CONFLICT(program_id, patient_id) DO UPDATE SET status = 'active', enrolled_at = datetime('now'), enrolled_by = excluded.enrolled_by`,
      program.id, p.id, req.user.id,
    );
    res.status(201).json({ ok: true });
  });

  r.post('/:id/unenroll', (req, res) => {
    const p = load(req);
    db.run("UPDATE enrollments SET status = 'ended' WHERE program_id = ? AND patient_id = ?", Number(req.body.program_id), p.id);
    res.json({ ok: true });
  });

  return r;
}
