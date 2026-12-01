// "Report a bug" (issue #8): a short sheet in the calm style. The report becomes a GitHub
// issue that Claude Code picks up (see BUGS.md). Opened from the map menu, or by shaking
// the phone where the browser allows it without asking.
import { useEffect, useRef, useState } from 'react';
import { Drawer } from 'vaul';
import { Bug, CircleCheck, CloudOff, ImagePlus, X } from 'lucide-react';
import { useStore } from '../store/store';
import { isBusDark } from '../lib/busPalette';
import { captureContext, describeScreen, MAX_PICK_BYTES, sendReport, shrinkImage, type SendResult, type Severity } from '../lib/bugReports';

const SEVERITY: { k: Severity; label: string; hint: string }[] = [
  { k: 'Broken', label: 'Broken', hint: 'I can’t do what I came to do' },
  { k: 'Annoying', label: 'Annoying', hint: 'It works, but badly' },
  { k: 'Cosmetic', label: 'Cosmetic', hint: 'It just looks wrong' },
];

export function ReportSheet() {
  const { reportOpen, setReportOpen, me } = useStore();
  const [what, setWhat] = useState('');
  const [expected, setExpected] = useState('');
  const [screen, setScreen] = useState('');
  const [severity, setSeverity] = useState<Severity>('Annoying');
  const [shareLoc, setShareLoc] = useState(false);
  const [shot, setShot] = useState<string | null>(null);
  const [shotError, setShotError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SendResult | null>(null);
  const first = useRef<HTMLTextAreaElement>(null);

  // a fresh form each time it opens, with the screen you were on
  useEffect(() => {
    if (!reportOpen) return;
    setWhat(''); setExpected(''); setSeverity('Annoying'); setShareLoc(false); setShot(null); setShotError(null); setResult(null);
    setScreen(describeScreen());
    const t = window.setTimeout(() => first.current?.focus(), 80);
    return () => clearTimeout(t);
  }, [reportOpen]);

  const close = () => setReportOpen(false);

  const pick = async (f: File | undefined) => {
    setShotError(null);
    if (!f) return;
    if (f.size > MAX_PICK_BYTES) { setShotError('That picture is over 5 MB. Try a smaller screenshot.'); return; }
    try { setShot(await shrinkImage(f)); } catch { setShotError('That file isn’t a picture this phone can read.'); }
  };

  const send = async () => {
    if (what.trim().length < 3 || busy) return;
    setBusy(true);
    const r = await sendReport({
      what, expected: expected || undefined, screen, severity,
      context: captureContext(isBusDark(), shareLoc ? me : null),
      screenshot: shot ?? undefined,
    });
    setBusy(false);
    setResult(r);
  };

  return (
    // its own (modal) drawer: the main sheet traps focus, and a second Radix dialog is the
    // supported way to take focus from it (Escape and tapping outside close it too)
    <Drawer.Root open={reportOpen} onOpenChange={setReportOpen}>
      <Drawer.Portal>
      <Drawer.Overlay className="report-backdrop" />
      <Drawer.Content className="report" aria-describedby={undefined}>
        <div className="report-grab" aria-hidden="true" />
        <header className="report-head">
          <span className="report-ico"><Bug size={20} aria-hidden="true" /></span>
          <Drawer.Title asChild><h2>Report a bug</h2></Drawer.Title>
          <button className="iconbtn ghost" aria-label="Close" onClick={close}><X size={22} /></button>
        </header>

        {result && result.status !== 'error' ? (
          <div className="report-done" role="status">
            {result.status === 'sent' ? <CircleCheck size={28} aria-hidden="true" /> : <CloudOff size={28} aria-hidden="true" />}
            <p>{result.status === 'sent'
              ? <>Thanks, it’s reported{result.number ? <> as <a href={result.url} target="_blank" rel="noreferrer">bug #{result.number}</a></> : null}. We’ll look at it soon.</>
              : <>Saved, will send when online. You can keep using the app.</>}</p>
            <button className="retry" onClick={close}>Done</button>
          </div>
        ) : (
          <form className="report-form" data-vaul-no-drag onSubmit={(e) => { e.preventDefault(); void send(); }}>
            <label className="field">
              <span>What happened? <i>(needed)</i></span>
              <textarea ref={first} value={what} onChange={(e) => setWhat(e.target.value)} rows={3} maxLength={2000} required
                placeholder="e.g. The 25 shows no live times at Holborn" />
            </label>
            <label className="field">
              <span>What did you expect?</span>
              <textarea value={expected} onChange={(e) => setExpected(e.target.value)} rows={2} maxLength={1000} />
            </label>
            <label className="field">
              <span>Screen</span>
              <input value={screen} onChange={(e) => setScreen(e.target.value)} maxLength={120} />
            </label>
            <fieldset className="field">
              <legend>How bad is it?</legend>
              <div className="report-sev" role="radiogroup" aria-label="How bad is it?">
                {SEVERITY.map((s) => (
                  <button type="button" key={s.k} role="radio" aria-checked={severity === s.k} onClick={() => setSeverity(s.k)}>
                    <b>{s.label}</b><small>{s.hint}</small>
                  </button>
                ))}
              </div>
            </fieldset>
            <div className="field">
              <span>Screenshot <i>(optional)</i></span>
              {shot ? (
                <div className="report-shot">
                  <img src={shot} alt="Your screenshot" />
                  <button type="button" className="ghostbtn" onClick={() => setShot(null)}>Remove</button>
                </div>
              ) : (
                <label className="ghostbtn report-pick">
                  <ImagePlus size={18} aria-hidden="true" /> Add a screenshot
                  <input type="file" accept="image/*" className="sr-only" onChange={(e) => void pick(e.target.files?.[0])} />
                </label>
              )}
              {shotError && <small className="report-err">{shotError}</small>}
            </div>
            <label className="report-check">
              <input type="checkbox" checked={shareLoc} onChange={(e) => setShareLoc(e.target.checked)} disabled={!me} />
              <span>Include my rough location (about 100 m){!me && <small> · location is off</small>}</span>
            </label>
            <p className="report-note">Reports are public on GitHub, so please don’t include names, phone numbers or other personal details. We add the app version, phone type, browser, light or dark mode and screen size.</p>
            <div className="report-foot">
              {result?.status === 'error' && <p className="report-err" role="alert">{result.message}</p>}
              <button type="submit" className="directions" disabled={busy || what.trim().length < 3}>{busy ? 'Sending…' : 'Send report'}</button>
            </div>
          </form>
        )}
      </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}

/** Shake to report, where the browser gives motion without a permission prompt (Android, most desktops). */
export function useShakeToReport() {
  const setReportOpen = useStore((s) => s.setReportOpen);
  useEffect(() => {
    const DM = (window as unknown as { DeviceMotionEvent?: { requestPermission?: unknown } }).DeviceMotionEvent;
    if (!DM || typeof DM.requestPermission === 'function') return; // iOS asks first: skip
    let hits: number[] = [];
    const onMotion = (e: DeviceMotionEvent) => {
      const a = e.acceleration ?? e.accelerationIncludingGravity;
      if (!a) return;
      const g = Math.hypot(a.x ?? 0, a.y ?? 0, a.z ?? 0) - (e.acceleration ? 0 : 9.81);
      if (g < 15) return;
      const now = Date.now();
      hits = [...hits.filter((t) => now - t < 900), now];
      if (hits.length >= 3 && !useStore.getState().reportOpen) { hits = []; setReportOpen(true); }
    };
    window.addEventListener('devicemotion', onMotion);
    return () => window.removeEventListener('devicemotion', onMotion);
  }, [setReportOpen]);
}
