import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useApi, useDebounced, Loader, PageTitle, Badge, Empty, Modal, Field, ErrorBox, useForm, Stat } from '../components/UI.jsx';
import { ugx, date, dateTime, age, phone, shortDay, daysUntil } from '../format.js';

const CONDITIONS = ['Hypertension', 'Diabetes', 'Pregnant', 'Asthma', 'Epilepsy', 'Sickle cell', 'Arthritis', 'TB treatment'];
const COMMON_ALLERGIES = ['Penicillin', 'Sulfa', 'NSAIDs', 'Quinine'];
const list = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean);

/** Allergy and condition badges used in lists, the POS and the patient page. */
export function ClinicalBadges({ patient, compact = false }) {
  const allergies = list(patient.allergies);
  const conditions = list(patient.conditions);
  if (!allergies.length && !conditions.length) return compact ? null : <span className="muted small">No allergies or conditions recorded</span>;
  return (
    <span className="row" style={{ gap: 4, display: 'inline-flex' }}>
      {allergies.map((a) => <Badge key={a} tone="red">⚠ {a} allergy</Badge>)}
      {conditions.map((c) => <Badge key={c} tone={c === 'Pregnant' ? 'blue' : 'amber'}>{c}</Badge>)}
    </span>
  );
}

export function PatientForm({ initial = {}, onSaved, id }) {
  const districts = useApi('/public/districts');
  const f = useForm({
    name: '', phone: '', sex: '', dob: '', district: '', village: '', nin: '', sms_consent: true,
    allergies: '', due_date: '', weight_kg: '', next_of_kin: '', next_of_kin_phone: '', notes: '',
    ...initial,
    conditions: list(initial.conditions),
    phone: initial.phone ? phone(initial.phone).replace('—', '') : '',
    next_of_kin_phone: initial.next_of_kin_phone ? phone(initial.next_of_kin_phone) : '',
  });
  const toggle = (c) => f.setValues((v) => ({ ...v, conditions: v.conditions.includes(c) ? v.conditions.filter((x) => x !== c) : [...v.conditions, c] }));
  const addAllergy = (a) => f.setValues((v) => ({ ...v, allergies: [...new Set([...list(v.allergies), a])].join(', ') }));
  const pregnant = f.values.conditions.includes('Pregnant');
  return (
    <form className="stack" onSubmit={f.submit(async (v) => onSaved(id ? await api.put(`/patients/${id}`, v) : await api.post('/patients', v)))}>
      <ErrorBox error={f.error} />
      <div className="form-grid">
        <Field label="Full name *" className="full"><input required autoFocus value={f.values.name} onChange={f.set('name')} /></Field>
        <Field label="Phone"><input type="tel" placeholder="0772 123456" value={f.values.phone} onChange={f.set('phone')} /></Field>
        <Field label="Sex">
          <select value={f.values.sex || ''} onChange={f.set('sex')}><option value="">—</option><option value="F">Female</option><option value="M">Male</option></select>
        </Field>
        <Field label="Date of birth"><input type="date" value={f.values.dob || ''} onChange={f.set('dob')} /></Field>
        <Field label="Weight (kg)"><input type="number" step="0.1" min="0" value={f.values.weight_kg ?? ''} onChange={f.set('weight_kg')} /></Field>
        <Field label="District">
          <select value={f.values.district || ''} onChange={f.set('district')}><option value="">—</option>{districts.data?.map((d) => <option key={d}>{d}</option>)}</select>
        </Field>
        <Field label="Village / cell"><input value={f.values.village || ''} onChange={f.set('village')} /></Field>
      </div>

      <div className="card" style={{ padding: 14, background: 'var(--danger-50)', borderColor: '#f5c9c9' }}>
        <Field label="Allergies (medicines the patient reacts to)">
          <input value={f.values.allergies || ''} onChange={f.set('allergies')} placeholder="None known" />
        </Field>
        <div className="row" style={{ marginTop: 8, gap: 6 }}>
          {COMMON_ALLERGIES.map((a) => <button type="button" key={a} className="btn sm secondary" onClick={() => addAllergy(a)}>+ {a}</button>)}
        </div>
      </div>

      <div>
        <strong className="small">Conditions</strong>
        <div className="row" style={{ marginTop: 8, gap: 6 }}>
          {CONDITIONS.filter((c) => c !== 'Pregnant' || f.values.sex !== 'M').map((c) => (
            <button type="button" key={c} className={`btn sm ${f.values.conditions.includes(c) ? '' : 'secondary'}`} onClick={() => toggle(c)} aria-pressed={f.values.conditions.includes(c)}>{c}</button>
          ))}
        </div>
        {pregnant && <div style={{ marginTop: 10, maxWidth: 260 }}><Field label="Expected delivery date"><input type="date" value={f.values.due_date || ''} onChange={f.set('due_date')} /></Field></div>}
      </div>

      <div className="form-grid">
        <Field label="Next of kin"><input value={f.values.next_of_kin || ''} onChange={f.set('next_of_kin')} /></Field>
        <Field label="Next of kin phone"><input type="tel" value={f.values.next_of_kin_phone || ''} onChange={f.set('next_of_kin_phone')} /></Field>
        <Field label="NIN (optional)"><input value={f.values.nin || ''} onChange={f.set('nin')} maxLength={14} /></Field>
        <Field label="Notes" className="full"><textarea rows={2} value={f.values.notes || ''} onChange={f.set('notes')} placeholder="Language, preferences, anything the next pharmacist should know" /></Field>
        <label className="field inline full"><input type="checkbox" checked={!!f.values.sms_consent} onChange={f.set('sms_consent')} /> Patient agrees to receive SMS reminders</label>
      </div>
      <div className="form-actions"><button className="btn" disabled={f.busy}>{f.busy ? 'Saving…' : 'Save patient'}</button></div>
    </form>
  );
}

export default function Patients() {
  const nav = useNavigate();
  const { activePharmacy } = useAuth();
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const state = useApi(`/patients?q=${encodeURIComponent(dq)}`, [dq, activePharmacy]);
  const [adding, setAdding] = useState(false);
  return (
    <div className="page">
      <PageTitle title="Patients" subtitle="Patients registered at this facility, with allergies, conditions and visit history.">
        <button className="btn" onClick={() => setAdding(true)}>+ Register patient</button>
      </PageTitle>
      <input placeholder="Search by name, phone, NIN or condition (e.g. Diabetes)…" value={q} onChange={(e) => setQ(e.target.value)} style={{ marginBottom: 12 }} aria-label="Search patients" />
      <Loader state={state}>{(rows) => (
        <div className="card flush">
          <div className="row between" style={{ padding: '12px 16px' }}>
            <strong>{rows.length}{rows.length === 200 ? '+' : ''} patients</strong>
            <span className="small muted">{rows.filter((p) => p.allergies).length} with allergies · {rows.filter((p) => /Hypertension|Diabetes/.test(p.conditions || '')).length} chronic · {rows.filter((p) => /Pregnant/.test(p.conditions || '')).length} pregnant</span>
          </div>
          {!rows.length ? <Empty>No patients found.</Empty> : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Name</th><th>Phone</th><th>Sex / age</th><th>Allergies &amp; conditions</th><th>Programmes</th><th className="num">Visits</th><th>Last visit</th></tr></thead>
                <tbody>
                  {rows.map((p) => (
                    <tr key={p.id} className="clickable" onClick={() => nav(`/app/patients/${p.id}`)}>
                      <td><strong>{p.name}</strong></td>
                      <td className="nowrap">{phone(p.phone)}</td>
                      <td>{p.sex || '—'}{p.dob ? ` · ${age(p.dob)}y` : ''}</td>
                      <td><ClinicalBadges patient={p} compact /></td>
                      <td>{p.programs ? p.programs.split(',').map((c) => <Badge key={c} tone="green">{c}</Badge>) : '—'}</td>
                      <td className="num">{p.visits}</td>
                      <td className="nowrap">{date(p.last_visit)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}</Loader>
      {adding && <Modal title="Register patient" onClose={() => setAdding(false)} wide><PatientForm onSaved={(p) => nav(`/app/patients/${p.id}`)} /></Modal>}
    </div>
  );
}

/** Blood pressure (and glucose) trend, oldest to newest. */
function VitalsChart({ vitals }) {
  const pts = [...vitals].reverse().filter((v) => v.bp_systolic);
  if (pts.length < 2) return null;
  const W = 520;
  const H = 170;
  const pad = { l: 36, r: 10, t: 10, b: 24 };
  const min = 50;
  const max = Math.max(190, ...pts.map((p) => p.bp_systolic + 10));
  const x = (i) => pad.l + (i * (W - pad.l - pad.r)) / (pts.length - 1);
  const y = (v) => H - pad.b - ((v - min) / (max - min)) * (H - pad.t - pad.b);
  const line = (k) => pts.map((p, i) => `${i ? 'L' : 'M'}${x(i)},${y(p[k])}`).join(' ');
  return (
    <div>
      <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Blood pressure trend">
        <rect x={pad.l} y={y(140)} width={W - pad.l - pad.r} height={y(90) - y(140)} fill="var(--brand-50)" />
        {[60, 90, 120, 140, 160, 180].filter((t) => t <= max).map((t) => (
          <g key={t}><line className="gridline" x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} /><text className="axis" x={pad.l - 6} y={y(t) + 4} textAnchor="end">{t}</text></g>
        ))}
        <path d={line('bp_systolic')} fill="none" stroke="var(--danger)" strokeWidth="2.5" />
        <path d={line('bp_diastolic')} fill="none" stroke="var(--info)" strokeWidth="2.5" />
        {pts.map((p, i) => (
          <g key={p.id}>
            <circle cx={x(i)} cy={y(p.bp_systolic)} r="4" fill="var(--danger)" />
            <circle cx={x(i)} cy={y(p.bp_diastolic)} r="4" fill="var(--info)" />
            <text className="axis" x={x(i)} y={H - 6} textAnchor="middle">{shortDay(p.recorded_at.slice(0, 10))}</text>
          </g>
        ))}
      </svg>
      <div className="legend"><span><i style={{ background: 'var(--danger)' }} />Systolic</span><span><i style={{ background: 'var(--info)' }} />Diastolic</span><span><i style={{ background: 'var(--brand-50)', border: '1px solid var(--brand-100)' }} />Target zone</span></div>
    </div>
  );
}

const bpTone = (s, d) => (s >= 160 || d >= 100 ? 'red' : s >= 140 || d >= 90 ? 'amber' : 'green');
const gluTone = (g) => (g >= 11 ? 'red' : g >= 7.8 ? 'amber' : 'green');

function VitalsForm({ patient, onSaved }) {
  const f = useForm({ bp_systolic: '', bp_diastolic: '', glucose_mmol: '', weight_kg: '', temperature_c: '', malaria_rdt: '', notes: '' });
  const s = Number(f.values.bp_systolic);
  const d = Number(f.values.bp_diastolic);
  return (
    <form className="stack" onSubmit={f.submit(async (v) => onSaved(await api.post(`/patients/${patient.id}/vitals`, v)))}>
      <ErrorBox error={f.error} />
      <div className="form-grid">
        <Field label="BP systolic (top)"><input type="number" inputMode="numeric" value={f.values.bp_systolic} onChange={f.set('bp_systolic')} placeholder="130" /></Field>
        <Field label="BP diastolic (bottom)"><input type="number" inputMode="numeric" value={f.values.bp_diastolic} onChange={f.set('bp_diastolic')} placeholder="85" /></Field>
        <Field label="Blood glucose (mmol/L)"><input type="number" step="0.1" value={f.values.glucose_mmol} onChange={f.set('glucose_mmol')} /></Field>
        <Field label="Weight (kg)"><input type="number" step="0.1" value={f.values.weight_kg} onChange={f.set('weight_kg')} placeholder={patient.weight_kg || ''} /></Field>
        <Field label="Temperature (°C)"><input type="number" step="0.1" value={f.values.temperature_c} onChange={f.set('temperature_c')} /></Field>
        <Field label="Malaria RDT">
          <select value={f.values.malaria_rdt} onChange={f.set('malaria_rdt')}><option value="">Not done</option><option value="negative">Negative</option><option value="positive">Positive</option></select>
        </Field>
        <Field label="Notes" className="full"><input value={f.values.notes} onChange={f.set('notes')} /></Field>
      </div>
      {s > 0 && d > 0 && (s >= 180 || d >= 110) && <div className="alert error">Very high blood pressure. Refer the patient to a health facility today.</div>}
      {Number(f.values.glucose_mmol) >= 15 && <div className="alert error">Very high blood sugar. Refer the patient to a health facility.</div>}
      <div className="form-actions"><button className="btn" disabled={f.busy}>Save readings</button></div>
    </form>
  );
}

export function PatientDetail() {
  const { id } = useParams();
  const state = useApi(`/patients/${id}`, [id]);
  const programs = useApi('/programs?active=1');
  const [editing, setEditing] = useState(false);
  const [enrolling, setEnrolling] = useState(false);
  const [recording, setRecording] = useState(false);
  const [err, setErr] = useState(null);
  const [programId, setProgramId] = useState('');

  const enroll = async () => {
    setErr(null);
    try { await api.post(`/patients/${id}/enroll`, { program_id: Number(programId) }); setEnrolling(false); state.reload(); } catch (e) { setErr(e); }
  };
  const unenroll = async (pid) => { await api.post(`/patients/${id}/unenroll`, { program_id: pid }); state.reload(); };

  return (
    <div className="page">
      <Loader state={state}>{(p) => {
        const active = p.enrollments.filter((e) => e.status === 'active');
        const available = (programs.data || []).filter((pr) => pr.requires_enrollment && !active.some((e) => e.program_id === pr.id));
        const last = p.vitals[0];
        const lastBp = p.vitals.find((v) => v.bp_systolic);
        const lastGlu = p.vitals.find((v) => v.glucose_mmol);
        const dueIn = p.due_date ? daysUntil(p.due_date) : null;
        return (
          <>
            <PageTitle title={p.name} subtitle={`Registered ${date(p.created_at)}${p.dob ? ` · ${age(p.dob)} years` : ''}${p.sex ? ` · ${p.sex === 'F' ? 'Female' : 'Male'}` : ''}`}>
              <Link className="btn" to="/app/pos">+ New sale</Link>
              <button className="btn secondary" onClick={() => setRecording(true)}>Record vitals</button>
              <button className="btn secondary" onClick={() => setEditing(true)}>Edit</button>
            </PageTitle>

            {p.allergies && <div className="alert error" style={{ marginBottom: 16 }}><strong>⚠ Allergies: {p.allergies}.</strong> The till will warn before any matching medicine is sold.</div>}

            <div className="grid cols-4" style={{ marginBottom: 16 }}>
              <Stat label="Last blood pressure" value={lastBp ? <span style={{ color: `var(--${{ red: 'danger', amber: 'warn', green: 'brand' }[bpTone(lastBp.bp_systolic, lastBp.bp_diastolic)]})` }}>{lastBp.bp_systolic}/{lastBp.bp_diastolic}</span> : '—'} sub={lastBp ? date(lastBp.recorded_at) : 'Not recorded'} />
              <Stat label="Last blood glucose" value={lastGlu ? <span style={{ color: `var(--${{ red: 'danger', amber: 'warn', green: 'brand' }[gluTone(lastGlu.glucose_mmol)]})` }}>{lastGlu.glucose_mmol} mmol/L</span> : '—'} sub={lastGlu ? date(lastGlu.recorded_at) : 'Not recorded'} />
              <Stat label="Weight" value={p.weight_kg ? `${p.weight_kg} kg` : '—'} sub={last?.weight_kg ? `measured ${date(last.recorded_at)}` : ''} />
              <Stat label="Refills on time" value={p.adherence ? `${p.adherence.pct}%` : '—'} sub={p.adherence ? `${p.adherence.on_time} of ${p.adherence.refills} refills` : 'No repeat medicines yet'} tone={p.adherence && p.adherence.pct < 60 ? 'danger' : undefined} />
            </div>

            <div className="grid cols-3" style={{ marginBottom: 16 }}>
              <div className="card">
                <h3>Clinical profile</h3>
                <div className="stack small" style={{ gap: 8 }}>
                  <div><ClinicalBadges patient={p} /></div>
                  {dueIn != null && <div><span className="muted">Expected delivery:</span> {date(p.due_date)} {dueIn >= 0 ? <Badge tone="blue">in {Math.round(dueIn / 7)} weeks</Badge> : <Badge tone="amber">due date passed</Badge>}</div>}
                  <div><span className="muted">Phone:</span> {phone(p.phone)} {p.phone && !p.sms_consent && <Badge tone="amber">No SMS</Badge>}</div>
                  <div><span className="muted">Next of kin:</span> {p.next_of_kin || '—'} {p.next_of_kin_phone && <span className="muted">· {phone(p.next_of_kin_phone)}</span>}</div>
                  <div><span className="muted">Location:</span> {[p.village, p.district].filter(Boolean).join(', ') || '—'}</div>
                  <div><span className="muted">NIN:</span> {p.nin || '—'}</div>
                  {p.notes && <div className="alert info small">{p.notes}</div>}
                </div>
              </div>
              <div className="card" style={{ gridColumn: 'span 2' }}>
                <div className="card-head"><h3>Current medicines</h3><span className="small muted">From purchases with a refill period</span></div>
                {!p.medicines.length ? <p className="muted small">No repeat medicines. Enter “Refill in X days” at the till to track long-term treatment.</p> : (
                  <div className="table-wrap"><table className="table">
                    <thead><tr><th>Medicine</th><th>Last filled</th><th className="num">Supply</th><th>Runs out</th><th className="num">Fills</th></tr></thead>
                    <tbody>{p.medicines.map((m) => (
                      <tr key={m.product_id}>
                        <td><strong>{m.name}</strong> <span className="small muted">{m.strength}</span></td>
                        <td className="small nowrap">{date(m.last_filled)}</td>
                        <td className="num">{m.days_supply} days</td>
                        <td>{m.status === 'overdue' ? <Badge tone="red">ran out {date(m.runs_out)}</Badge> : m.status === 'due' ? <Badge tone="amber">{date(m.runs_out)}</Badge> : date(m.runs_out)}</td>
                        <td className="num">{m.fills}</td>
                      </tr>
                    ))}</tbody>
                  </table></div>
                )}
              </div>
            </div>

            <div className="grid cols-2" style={{ marginBottom: 16, alignItems: 'start' }}>
              <div className="card">
                <div className="card-head"><h3>Vitals</h3><button className="btn sm" onClick={() => setRecording(true)}>+ Record</button></div>
                {!p.vitals.length ? <Empty>No readings yet. Record blood pressure, sugar or weight at each visit.</Empty> : (
                  <>
                    <VitalsChart vitals={p.vitals} />
                    <div className="table-wrap" style={{ marginTop: 10, maxHeight: 260, overflowY: 'auto' }}><table className="table">
                      <thead><tr><th>Date</th><th>BP</th><th>Glucose</th><th>Weight</th><th>Other</th></tr></thead>
                      <tbody>{p.vitals.map((v) => (
                        <tr key={v.id}>
                          <td className="small nowrap">{date(v.recorded_at)}</td>
                          <td>{v.bp_systolic ? <Badge tone={bpTone(v.bp_systolic, v.bp_diastolic)}>{v.bp_systolic}/{v.bp_diastolic}</Badge> : '—'}</td>
                          <td>{v.glucose_mmol ? <Badge tone={gluTone(v.glucose_mmol)}>{v.glucose_mmol}</Badge> : '—'}</td>
                          <td>{v.weight_kg ? `${v.weight_kg} kg` : '—'}</td>
                          <td className="small">{[v.temperature_c && `${v.temperature_c}°C`, v.malaria_rdt && `RDT ${v.malaria_rdt}`, v.notes].filter(Boolean).join(' · ')}</td>
                        </tr>
                      ))}</tbody>
                    </table></div>
                  </>
                )}
              </div>
              <div className="card">
                <div className="card-head"><h3>Programmes</h3>{available.length > 0 && <button className="btn sm" onClick={() => setEnrolling(true)}>+ Enrol</button>}</div>
                {!p.enrollments.length ? <p className="muted small">Not enrolled in any programme. Open programmes (malaria, child health, family planning) apply without enrolment.</p> : (
                  <div className="stack" style={{ gap: 8 }}>
                    {p.enrollments.map((e) => (
                      <div key={e.id} className="row between">
                        <span><Badge tone={e.status === 'active' ? 'green' : ''}>{e.code}</Badge> <strong>{e.program_name}</strong> <span className="small muted">since {date(e.enrolled_at)}</span></span>
                        {e.status === 'active' ? <button className="btn sm ghost" onClick={() => unenroll(e.program_id)}>End</button> : <span className="small muted">ended</span>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="card flush">
              <div style={{ padding: '14px 16px' }}><h3 style={{ margin: 0 }}>Visit history</h3></div>
              {!p.sales.length ? <Empty>No purchases yet.</Empty> : (
                <div className="table-wrap">
                  <table className="table">
                    <thead><tr><th>Date</th><th>Receipt</th><th>Items</th><th>Programme</th><th className="num">Subsidy</th><th className="num">Paid</th></tr></thead>
                    <tbody>
                      {p.sales.map((s) => (
                        <tr key={s.id} style={s.voided ? { opacity: 0.5 } : undefined}>
                          <td className="nowrap">{dateTime(s.created_at)}</td>
                          <td><Link to={`/app/sales/${s.id}`} className="mono">{s.receipt_no}</Link></td>
                          <td className="small">{s.items}</td>
                          <td>{s.program_name || '—'}</td>
                          <td className="num">{s.subsidy_total ? ugx(s.subsidy_total) : '—'}</td>
                          <td className="num">{ugx(s.total)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
            {editing && <Modal title="Edit patient" onClose={() => setEditing(false)} wide><PatientForm id={p.id} initial={p} onSaved={() => { setEditing(false); state.reload(); }} /></Modal>}
            {recording && <Modal title={`Record vitals — ${p.name}`} onClose={() => setRecording(false)}><VitalsForm patient={p} onSaved={() => { setRecording(false); state.reload(); }} /></Modal>}
            {enrolling && (
              <Modal title="Enrol in programme" onClose={() => setEnrolling(false)}>
                <div className="stack">
                  <ErrorBox error={err} />
                  <Field label="Programme">
                    <select value={programId} onChange={(e) => setProgramId(e.target.value)}>
                      <option value="">Choose…</option>
                      {available.map((pr) => <option key={pr.id} value={pr.id}>{pr.name} — {pr.discount_percent}% off</option>)}
                    </select>
                  </Field>
                  {programId && <p className="small muted">{available.find((x) => String(x.id) === programId)?.description}</p>}
                  <div className="form-actions"><button className="btn" disabled={!programId} onClick={enroll}>Enrol patient</button></div>
                </div>
              </Modal>
            )}
          </>
        );
      }}</Loader>
    </div>
  );
}
