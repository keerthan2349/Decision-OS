import { useState, useEffect, useRef } from "react";
import { model } from "./gemini";

/* ── Decision OS ───────────────────────────────────────────────
   A live advisor built on the "decision-maker" skill. Type any real
   decision; the instrument runs the skill's framework and resolves it
   into a verdict with a confidence dial.                              */

const CATEGORIES = [
  { id: "purchase",   label: "Purchase",   criteria: "value, longevity, maintenance, usage frequency, resale" },
  { id: "career",     label: "Career",     criteria: "learning, income, risk, growth" },
  { id: "technology", label: "Technology", criteria: "reliability, ecosystem fit, ease of use, total cost of ownership" },
  { id: "business",   label: "Business",   criteria: "brand impact, trust, scalability, competitive advantage" },
  { id: "other",      label: "Other",      criteria: "value, opportunity cost, long-term usefulness, key tradeoffs" },
];

const SYSTEM_PROMPT = `You are Decision OS, a personal decision advisor.
Principles: prefer value over hype; prioritize long-term usefulness; weigh opportunity cost; surface the real tradeoffs; be practical and decisive; commit to a recommendation even under uncertainty. No hedging, no filler, no disclaimers.
Evaluate against the criteria relevant to the decision's category.
Return ONLY a JSON object — no markdown, no backticks, no preamble — with exactly this shape:
{
  "recommendation": "the call, in 1-3 punchy sentences",
  "pros": ["3-5 concrete advantages"],
  "cons": ["2-4 honest disadvantages"],
  "why": ["2-3 reasons this is the call"],
  "tradeoffs": { "gain": "what you gain", "lose": "what you give up" },
  "betterAlternative": "a stronger option if one clearly exists, otherwise exactly 'None'",
  "bottomLine": "one decisive sentence — exactly what to do",
  "confidence": 7
}
"confidence" is an integer from 1 to 10. Keep everything tight.`;

const EXAMPLES = [
  "Buy a used 2019 Mazda CX-5 now, or keep saving six months for new? My current car needs $2k of repairs.",
  "Take a $15k raise at a bigger company, or stay where I'm learning fast with more ownership?",
  "Switch our 4-person startup from Notion to Linear + Slab, or consolidate everything into Notion?",
  "Self-host our analytics to cut the $400/mo bill, or keep paying for the managed version?",
];

function extractJSON(raw) {
  let s = (raw || "").replace(/```json/gi, "").replace(/```/g, "").trim();
  const a = s.indexOf("{");
  const b = s.lastIndexOf("}");
  if (a !== -1 && b !== -1) s = s.slice(a, b + 1);
  return JSON.parse(s);
}

/* Semicircular confidence gauge — the signature element. */
function Dial({ value, deliberating }) {
  const [shown, setShown] = useState(0);
  const raf = useRef(null);

  useEffect(() => {
    if (deliberating) return;
    const target = Math.max(0, Math.min(10, value || 0));
    const start = performance.now();
    const from = shown;
    const dur = 900;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) { setShown(target); return; }
    const tick = (t) => {
      const p = Math.min(1, (t - start) / dur);
      const e = 1 - Math.pow(1 - p, 3); // easeOutCubic
      setShown(from + (target - from) * e);
      if (p < 1) raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, deliberating]);

  const c = deliberating ? 5.5 : shown;
  const angle = -90 + ((c - 1) / 9) * 180; // 1 → -90°, 10 → +90°
  const R = 92, CX = 110, CY = 110;
  // ticks
  const ticks = [];
  for (let i = 1; i <= 10; i++) {
    const a = (-90 + ((i - 1) / 9) * 180) * (Math.PI / 180);
    const r1 = R + 4, r2 = i % 3 === 1 ? R - 12 : R - 7;
    ticks.push(
      <line key={i}
        x1={CX + r1 * Math.sin(a)} y1={CY - r1 * Math.cos(a)}
        x2={CX + r2 * Math.sin(a)} y2={CY - r2 * Math.cos(a)}
        stroke="var(--ink-soft)" strokeWidth={i % 3 === 1 ? 2 : 1} opacity="0.5" />
    );
  }
  const na = angle * (Math.PI / 180);
  const nx = CX + (R - 18) * Math.sin(na);
  const ny = CY - (R - 18) * Math.cos(na);

  const band = c >= 7 ? "var(--sage)" : c >= 4 ? "var(--amber)" : "var(--clay)";

  return (
    <div className="dial">
      <svg viewBox="0 0 220 130" width="100%" style={{ display: "block" }} aria-hidden="true">
        <path d={`M ${CX - R} ${CY} A ${R} ${R} 0 0 1 ${CX + R} ${CY}`}
              fill="none" stroke="var(--line)" strokeWidth="10" strokeLinecap="round" />
        <path d={`M ${CX - R} ${CY} A ${R} ${R} 0 0 1 ${CX + R} ${CY}`}
              fill="none" stroke={band} strokeWidth="10" strokeLinecap="round"
              strokeDasharray={`${(Math.max(0,(c-1)/9)) * Math.PI * R} 999`}
              style={{ transition: "stroke-dasharray .25s linear, stroke .4s ease" }} />
        {ticks}
        <line className={"needle" + (deliberating ? " sweep" : "")}
              x1={CX} y1={CY} x2={nx} y2={ny}
              stroke={band} strokeWidth="3" strokeLinecap="round" />
        <circle cx={CX} cy={CY} r="6" fill="var(--paper)" stroke={band} strokeWidth="2.5" />
      </svg>
      <div className="dial-read">
        <span className="dial-num" style={{ color: band }}>
          {deliberating ? "··" : Math.round(shown)}
        </span>
        <span className="dial-den">/10</span>
      </div>
      <div className="dial-cap">{deliberating ? "WEIGHING" : "CONFIDENCE"}</div>
    </div>
  );
}

function List({ items, marker, tone }) {
  return (
    <ul className="plist">
      {(items || []).map((it, i) => (
        <li key={i}><span className="mk" style={{ color: tone }}>{marker}</span>{it}</li>
      ))}
    </ul>
  );
}

export default function DecisionOS() {
  const [text, setText] = useState("");
  const [cat, setCat] = useState("other");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);
  const [ph] = useState(() => EXAMPLES[Math.floor(Math.random() * EXAMPLES.length)]);
  const resultRef = useRef(null);

  async function decide() {
  const q = text.trim();
  if (!q || loading) return;

  const category = CATEGORIES.find((c) => c.id === cat);

  setLoading(true);
  setError("");
  setResult(null);

  try {
    const prompt = `
${SYSTEM_PROMPT}

Decision category: ${category.label}
Criteria: ${category.criteria}

Decision:
${q}
`;

    const response = await model.generateContent(prompt);
    const out = response.response.text();

    const parsed = extractJSON(out);

    setResult(parsed);

    setTimeout(() => {
      resultRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    }, 60);

  } catch (e) {
    console.error(e);
    setError("The instrument couldn't reach a verdict.");
  } finally {
    setLoading(false);
  }
}

  function onKey(e) {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") decide();
  }

  const altNone = result && (!result.betterAlternative ||
    /^none$/i.test(String(result.betterAlternative).trim()));

  return (
    <div className="dos">
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,400;9..144,500;9..144,600&family=Hanken+Grotesk:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;700&display=swap');

        .dos{
          --ink:#12211F; --ink-2:#0C1817; --panel:#16302C;
          --paper:#F1EBDC; --paper-2:#E7DECB;
          --amber:#E0A33E; --sage:#7C9A7F; --clay:#C5604A;
          --ink-soft:rgba(241,235,220,.60); --line:rgba(241,235,220,.13);
          --ser:'Fraunces',Georgia,serif; --san:'Hanken Grotesk',system-ui,sans-serif;
          --mono:'JetBrains Mono',ui-monospace,monospace;
          font-family:var(--san); color:var(--paper);
          background:
            radial-gradient(120% 80% at 80% -10%, rgba(224,163,62,.10), transparent 55%),
            radial-gradient(90% 70% at -10% 110%, rgba(124,154,127,.10), transparent 55%),
            var(--ink);
          min-height:100%; padding:34px clamp(16px,4vw,52px) 64px;
          box-sizing:border-box;
        }
        .dos *{box-sizing:border-box}
        .wrap{max-width:880px;margin:0 auto}

        .eyebrow{font-family:var(--mono);font-size:11px;letter-spacing:.34em;
          text-transform:uppercase;color:var(--amber);display:flex;align-items:center;gap:10px}
        .eyebrow::after{content:"";height:1px;flex:1;background:var(--line)}

        .hed{font-family:var(--ser);font-weight:500;line-height:1.04;letter-spacing:-.01em;
          font-size:clamp(34px,6.4vw,58px);margin:18px 0 4px}
        .hed em{font-style:italic;color:var(--amber)}
        .sub{color:var(--ink-soft);font-size:15px;max-width:46ch;margin:0 0 26px;line-height:1.5}

        .console{background:linear-gradient(180deg,var(--panel),var(--ink-2));
          border:1px solid var(--line);border-radius:18px;padding:18px;
          box-shadow:0 24px 60px -34px rgba(0,0,0,.7)}
        textarea{width:100%;min-height:104px;resize:vertical;background:transparent;border:none;
          outline:none;color:var(--paper);font-family:var(--san);font-size:17px;line-height:1.5;
          padding:6px 4px}
        textarea::placeholder{color:rgba(241,235,220,.34)}

        .chips{display:flex;flex-wrap:wrap;gap:8px;margin:8px 0 4px;border-top:1px solid var(--line);padding-top:14px}
        .chip{font-family:var(--mono);font-size:11px;letter-spacing:.12em;text-transform:uppercase;
          color:var(--ink-soft);background:transparent;border:1px solid var(--line);
          border-radius:999px;padding:7px 13px;cursor:pointer;transition:.18s}
        .chip:hover{border-color:rgba(241,235,220,.34);color:var(--paper)}
        .chip[aria-pressed="true"]{background:var(--amber);border-color:var(--amber);color:#26190A;font-weight:700}

        .row{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:14px}
        .hint{font-family:var(--mono);font-size:11px;color:rgba(241,235,220,.4);letter-spacing:.04em}
        .go{font-family:var(--mono);font-weight:700;letter-spacing:.1em;text-transform:uppercase;
          font-size:13px;color:#26190A;background:var(--amber);border:none;border-radius:11px;
          padding:13px 22px;cursor:pointer;display:inline-flex;align-items:center;gap:9px;transition:.18s;
          box-shadow:0 10px 24px -12px rgba(224,163,62,.8)}
        .go:hover{transform:translateY(-1px);background:#ecb255}
        .go:disabled{opacity:.55;cursor:wait;transform:none}
        .go .arr{font-size:15px}

        .err{margin-top:14px;font-family:var(--mono);font-size:12.5px;color:var(--clay);
          border:1px solid rgba(197,96,74,.4);border-radius:11px;padding:11px 14px;background:rgba(197,96,74,.08)}

        /* verdict */
        .verdict{margin-top:30px;background:var(--paper);color:#221c12;border-radius:20px;
          padding:clamp(20px,3.4vw,34px);box-shadow:0 36px 80px -40px rgba(0,0,0,.65);
          animation:rise .5s cubic-bezier(.2,.7,.2,1) both}
        @keyframes rise{from{opacity:0;transform:translateY(16px)}to{opacity:1;transform:none}}

        .vtop{display:flex;gap:clamp(18px,3vw,32px);align-items:center;flex-wrap:wrap}
        .dial{width:200px;flex:0 0 auto;text-align:center}
        .dial-read{margin-top:-8px;font-family:var(--mono);line-height:1}
        .dial-num{font-size:46px;font-weight:700}
        .dial-den{font-size:16px;color:#9b9484;margin-left:3px}
        .dial-cap{font-family:var(--mono);font-size:10px;letter-spacing:.28em;color:#9b9484;margin-top:6px}
        .needle{transform-origin:110px 110px;transition:transform .9s cubic-bezier(.2,.8,.2,1)}
        .needle.sweep{animation:sweep 1.6s ease-in-out infinite}
        @keyframes sweep{0%,100%{transform:rotate(-34deg)}50%{transform:rotate(34deg)}}

        .vlede{flex:1;min-width:240px}
        .vlede .tag{font-family:var(--mono);font-size:10px;letter-spacing:.28em;color:var(--clay);text-transform:uppercase}
        .reco{font-family:var(--ser);font-weight:500;font-size:clamp(21px,2.7vw,28px);
          line-height:1.22;letter-spacing:-.01em;margin:9px 0 0;color:#1c1710}

        .rule{height:1px;background:#221c1216;margin:24px 0}
        .grid2{display:grid;grid-template-columns:1fr 1fr;gap:clamp(18px,3vw,34px)}
        .col h4,.blk h4{font-family:var(--mono);font-size:10px;letter-spacing:.26em;text-transform:uppercase;
          color:#7a7263;margin:0 0 11px}
        .plist{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:9px}
        .plist li{display:flex;gap:10px;font-size:15px;line-height:1.45;color:#2c2619}
        .plist .mk{font-family:var(--mono);font-weight:700;flex:0 0 auto;line-height:1.5}

        .blk{margin-top:22px}
        .trade{display:grid;grid-template-columns:1fr 1fr;gap:14px}
        .tcard{border:1px solid #221c1216;border-radius:13px;padding:14px 15px;background:#ffffff5e}
        .tcard .lab{font-family:var(--mono);font-size:10px;letter-spacing:.2em;text-transform:uppercase;margin-bottom:6px}
        .tcard p{margin:0;font-size:14.5px;line-height:1.45;color:#2c2619}
        .gain .lab{color:var(--sage)} .lose .lab{color:var(--clay)}

        .alt p{margin:0;font-size:15px;line-height:1.5;color:#2c2619}
        .alt .none{color:#8c8474;font-style:italic}

        .bottom{margin-top:24px;border-top:2px solid #221c12;padding-top:16px;display:flex;gap:14px;align-items:baseline}
        .bottom .lab{font-family:var(--mono);font-size:10px;letter-spacing:.24em;color:var(--clay);text-transform:uppercase;flex:0 0 auto;padding-top:4px}
        .bottom p{margin:0;font-family:var(--ser);font-weight:500;font-size:clamp(18px,2.3vw,23px);line-height:1.3;color:#1c1710}

        .foot{margin-top:26px;text-align:center;font-family:var(--mono);font-size:10.5px;
          letter-spacing:.16em;color:rgba(241,235,220,.32);text-transform:uppercase}

        @media (max-width:620px){
          .grid2,.trade{grid-template-columns:1fr}
          .vtop{flex-direction:column;text-align:center}
          .vlede{text-align:left}
        }
        @media (prefers-reduced-motion:reduce){
          .verdict{animation:none}.needle{transition:none}.needle.sweep{animation:none}
        }
      `}</style>

      <div className="wrap">
        <div className="eyebrow">Decision&nbsp;OS · v1</div>
        <h1 className="hed">Stop circling. <em>Make the call.</em></h1>
        <p className="sub">
          Lay out the decision exactly as it sits in your head — the messy version. The
          instrument weighs it against what matters and hands back a verdict.
        </p>

        <div className="console">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKey}
            placeholder={ph}
            aria-label="Describe your decision"
          />
          <div className="chips" role="group" aria-label="Decision type">
            {CATEGORIES.map((c) => (
              <button key={c.id} className="chip"
                aria-pressed={cat === c.id}
                onClick={() => setCat(c.id)}>{c.label}</button>
            ))}
          </div>
          <div className="row">
            <span className="hint">⌘ + ↵ to run</span>
            <button className="go" onClick={decide} disabled={loading || !text.trim()}>
              {loading ? "Deliberating…" : <>Decide <span className="arr">→</span></>}
            </button>
          </div>
          {error && <div className="err">{error}</div>}
        </div>

        {(loading || result) && (
          <div className="verdict" ref={resultRef}>
            <div className="vtop">
              <Dial value={result?.confidence ?? 0} deliberating={loading} />
              <div className="vlede">
                <div className="tag">{loading ? "Running the framework" : "The call"}</div>
                <p className="reco">
                  {loading
                    ? "Weighing value, opportunity cost, and the tradeoffs you'd actually feel…"
                    : result.recommendation}
                </p>
              </div>
            </div>

            {result && !loading && (
              <>
                <div className="rule" />
                <div className="grid2">
                  <div className="col">
                    <h4>For it</h4>
                    <List items={result.pros} marker="+" tone="var(--sage)" />
                  </div>
                  <div className="col">
                    <h4>Against it</h4>
                    <List items={result.cons} marker="–" tone="var(--clay)" />
                  </div>
                </div>

                <div className="blk">
                  <h4>Why this is the call</h4>
                  <List items={result.why} marker="›" tone="#a9842f" />
                </div>

                <div className="blk">
                  <h4>The tradeoff</h4>
                  <div className="trade">
                    <div className="tcard gain">
                      <div className="lab">You gain</div>
                      <p>{result.tradeoffs?.gain}</p>
                    </div>
                    <div className="tcard lose">
                      <div className="lab">You give up</div>
                      <p>{result.tradeoffs?.lose}</p>
                    </div>
                  </div>
                </div>

                <div className="blk alt">
                  <h4>Better path</h4>
                  {altNone
                    ? <p className="none">None — this is the strongest option on the table.</p>
                    : <p>{result.betterAlternative}</p>}
                </div>

                <div className="bottom">
                  <span className="lab">Bottom line</span>
                  <p>{result.bottomLine}</p>
                </div>
              </>
            )}
          </div>
        )}

        <div className="foot">Value over hype · Long-term over loud · No analysis paralysis</div>
      </div>
    </div>
  );
}
