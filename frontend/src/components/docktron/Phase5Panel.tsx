// Phase 5 — Goals, negotiation limits, price tracking, jobs, tutor, news, podcast.
import { useState } from "react";
import {
  NEWS_PRESETS, addGoal, addNegotiation, addPriceWatch, checkPrice, cvCheck,
  draftOffer, fetchNews, fetchNewsPreset, listGoals, listNegotiations,
  listPriceWatches, makeQuiz, offerLadder, podcastScript, priceVerdict,
  removeGoal, removePriceWatch, scoreQuiz, searchJobsFree, searchJobsReed,
  setGoalProgress, setJobKey, setNegotiationStatus,
  type Goal, type JobResult, type Negotiation, type NewsItem, type PriceWatch, type QuizQuestion,
} from "../../lib/docktron-life";
import { speak, stopSpeaking } from "../../lib/docktron-voice";
import { dueJobs, listJobs, runJob } from "../../lib/docktron-schedule-docs";
import { Btn, GhostBtn, Grid, Note, Row, Section, inputStyle } from "./ui";


export function Phase5Panel() {
  const [goals, setGoals] = useState<Goal[]>(listGoals());
  const [goalTitle, setGoalTitle] = useState("");
  const [goalTarget, setGoalTarget] = useState("");
  const [negs, setNegs] = useState<Negotiation[]>(listNegotiations());
  const [negItem, setNegItem] = useState("");
  const [negAsking, setNegAsking] = useState("");
  const [negMax, setNegMax] = useState("");
  const [negWalk, setNegWalk] = useState("");
  const [draft, setDraft] = useState("");
  const [prices, setPrices] = useState<PriceWatch[]>(listPriceWatches());
  const [priceName, setPriceName] = useState("");
  const [priceUrl, setPriceUrl] = useState("");
  const [priceTarget, setPriceTarget] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [reedKey, setReedKey] = useState("");
  const [jobQuery, setJobQuery] = useState("retail assistant");
  const [jobLocation, setJobLocation] = useState("Southend-on-Sea");
  const [jobs, setJobs] = useState<JobResult[]>([]);
  const [cvOriginal, setCvOriginal] = useState("");
  const [cvTailored, setCvTailored] = useState("");
  const [cvWarnings, setCvWarnings] = useState<string[]>([]);
  const [tutorText, setTutorText] = useState("");
  const [quiz, setQuiz] = useState<QuizQuestion[]>([]);
  const [answers, setAnswers] = useState<string[]>([]);
  const [quizResult, setQuizResult] = useState("");
  const [news, setNews] = useState<NewsItem[]>([]);
  const [status, setStatus] = useState("");

  const run = async (fn: () => Promise<void>) => {
    try { await fn(); } catch (e) { setStatus(e instanceof Error ? e.message : String(e)); }
  };

  return (
    <Grid>
      <Section title="Goals" hint="Durable outcomes with progress. Docktron tracks; you decide.">
        <Row>
          <input style={{ ...inputStyle, flex: 1, minWidth: 160 }} placeholder="Goal, e.g. Get a retail job" value={goalTitle} onChange={(e) => setGoalTitle(e.target.value)} />
          <input style={{ ...inputStyle, flex: 1, minWidth: 140 }} placeholder="Target / by when" value={goalTarget} onChange={(e) => setGoalTarget(e.target.value)} />
          <Btn onClick={() => { if (goalTitle.trim()) { addGoal(goalTitle, goalTarget); setGoals(listGoals()); setGoalTitle(""); } }}>Add goal</Btn>
        </Row>
        {goals.map((g) => (
          <Row key={g.id}>
            <span style={{ fontSize: 14, flex: 1, minWidth: 180 }}>{g.done ? "✓ " : ""}{g.title} <span style={{ opacity: 0.7 }}>{g.target}</span></span>
            <input type="range" min={0} max={100} step={10} value={g.progress}
              onChange={(e) => { setGoalProgress(g.id, Number(e.target.value)); setGoals(listGoals()); }} />
            <span style={{ fontSize: 13 }}>{g.progress}%</span>
            <GhostBtn onClick={() => { removeGoal(g.id); setGoals(listGoals()); }}>Delete</GhostBtn>
          </Row>
        ))}
      </Section>

      <Section title="Negotiation (with limits)" hint="Docktron drafts offers inside your maximum. You send them; it never agrees a price for you.">
        <Row>
          <input style={{ ...inputStyle, flex: 1, minWidth: 150 }} placeholder="Item" value={negItem} onChange={(e) => setNegItem(e.target.value)} />
          <input style={{ ...inputStyle, width: 110 }} type="number" placeholder="Asking £" value={negAsking} onChange={(e) => setNegAsking(e.target.value)} />
          <input style={{ ...inputStyle, width: 110 }} type="number" placeholder="Your max £" value={negMax} onChange={(e) => setNegMax(e.target.value)} />
        </Row>
        <Row>
          <input style={{ ...inputStyle, flex: 1, minWidth: 180 }} placeholder="Walk-away condition, e.g. if delivery > £10" value={negWalk} onChange={(e) => setNegWalk(e.target.value)} />
          <Btn onClick={() => void run(async () => {
            addNegotiation(negItem, Number(negAsking) || 0, Number(negMax) || 0, negWalk);
            setNegs(listNegotiations());
          })}>Set limit</Btn>
        </Row>
        {negs.map((n) => (
          <div key={n.id} style={{ borderTop: "1px solid var(--color-border)", padding: "8px 0" }}>
            <span style={{ fontSize: 14 }}>{n.item}: asking £{n.askingPrice}, your max £{n.maxPrice} · {n.status}</span>
            <Row>
              {offerLadder(n).map((offer) => (
                <GhostBtn key={offer} onClick={() => setDraft(draftOffer(n, offer))}>Draft £{offer}</GhostBtn>
              ))}
              <GhostBtn onClick={() => { setNegotiationStatus(n.id, "walked-away"); setNegs(listNegotiations()); }}>Walk away</GhostBtn>
            </Row>
          </div>
        ))}
        {draft ? <pre style={{ whiteSpace: "pre-wrap", fontSize: 13 }}>{draft}</pre> : null}
      </Section>

      <Section title="Price tracking" hint="Checks readable page text for a £ price. Prepare-only shopping: you log in and pay.">
        <label style={{ fontSize: 13 }}><input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} /> Confirm online checks (Ask-first)</label>
        <Row>
          <input style={{ ...inputStyle, maxWidth: 170 }} placeholder="Item name" value={priceName} onChange={(e) => setPriceName(e.target.value)} />
          <input style={{ ...inputStyle, flex: 1, minWidth: 170 }} placeholder="https://product page" value={priceUrl} onChange={(e) => setPriceUrl(e.target.value)} />
          <input style={{ ...inputStyle, width: 110 }} type="number" placeholder="Target £" value={priceTarget} onChange={(e) => setPriceTarget(e.target.value)} />
          <Btn onClick={() => { addPriceWatch(priceName, priceUrl, Number(priceTarget) || 0); setPrices(listPriceWatches()); }}>Watch</Btn>
        </Row>
        {prices.map((w) => (
          <Row key={w.id}>
            <span style={{ fontSize: 13, flex: 1, minWidth: 190 }}>{w.name} — {priceVerdict(w)} {w.history.length ? `(${w.history.length} checks)` : ""}</span>
            <GhostBtn onClick={() => void run(async () => { await checkPrice(w.id, confirmed); setPrices(listPriceWatches()); })}>Check price</GhostBtn>
            <GhostBtn onClick={() => { removePriceWatch(w.id); setPrices(listPriceWatches()); }}>Remove</GhostBtn>
          </Row>
        ))}
      </Section>

      <Section id="jobs" title="Jobs — free search, no key needed" hint="Search and shortlist only — no auto-apply, ever. CV check flags invented claims.">
        <Row>
          <input style={{ ...inputStyle, flex: 1, minWidth: 150 }} placeholder="Keywords" value={jobQuery} onChange={(e) => setJobQuery(e.target.value)} />
          <input style={{ ...inputStyle, maxWidth: 180 }} placeholder="Location" value={jobLocation} onChange={(e) => setJobLocation(e.target.value)} />
        </Row>
        <Row>
          <Btn big onClick={() => void run(async () => {
            setJobs(await searchJobsFree(`${jobQuery} ${jobLocation}`.trim(), confirmed));
            setStatus("Free job search done — no key used.");
          })}>🔍 Search jobs free (no key)</Btn>
        </Row>
        <Note>Free search needs no account and no API key. Want Reed's listings too? Add your own free Reed key below — optional.</Note>
        <Row>
          <input style={{ ...inputStyle, flex: 1, minWidth: 170 }} type="password" placeholder="Reed API key (optional, free)" value={reedKey} onChange={(e) => setReedKey(e.target.value)} />
          <GhostBtn onClick={() => { setJobKey("reed", reedKey); setReedKey(""); setStatus("Reed key saved on this phone."); }}>Save key</GhostBtn>
          <GhostBtn onClick={() => void run(async () => setJobs(await searchJobsReed(jobQuery, jobLocation, confirmed)))}>Search Reed</GhostBtn>
        </Row>
        <ul style={{ fontSize: 14, paddingInlineStart: 18 }}>
          {jobs.map((j) => (
            <li key={j.url} style={{ marginBottom: 6 }}>
              <a href={j.url} target="_blank" rel="noreferrer">{j.title}</a> — {j.company}, {j.location} · {j.salary}
            </li>
          ))}
        </ul>
        <textarea style={{ ...inputStyle, minHeight: 70, marginBottom: 8 }} placeholder="Your original CV text" value={cvOriginal} onChange={(e) => setCvOriginal(e.target.value)} />
        <textarea style={{ ...inputStyle, minHeight: 70 }} placeholder="Tailored CV text to check" value={cvTailored} onChange={(e) => setCvTailored(e.target.value)} />
        <Row><GhostBtn onClick={() => setCvWarnings(cvCheck(cvOriginal, cvTailored))}>Check tailored CV</GhostBtn></Row>
        {cvWarnings.map((w, i) => <Note key={i}>⚠ {w}</Note>)}
        {cvOriginal && cvTailored && cvWarnings.length === 0 ? <Note>No invented-claim warnings. Still read it yourself before sending.</Note> : null}
      </Section>

      <Section title="Tutor" hint="Paste study text; Docktron makes a cloze quiz from it, on-phone.">
        <textarea style={{ ...inputStyle, minHeight: 100 }} placeholder="Paste notes or a chapter…" value={tutorText} onChange={(e) => setTutorText(e.target.value)} />
        <Row><Btn onClick={() => { setQuiz(makeQuiz(tutorText)); setAnswers([]); setQuizResult(""); }}>Make quiz</Btn></Row>
        {quiz.map((q, i) => (
          <Row key={i}>
            <span style={{ fontSize: 14, flex: 1, minWidth: 200 }}>{i + 1}. {q.question}</span>
            <input style={{ ...inputStyle, maxWidth: 170 }} placeholder="Your answer" value={answers[i] ?? ""}
              onChange={(e) => { const next = [...answers]; next[i] = e.target.value; setAnswers(next); }} />
          </Row>
        ))}
        {quiz.length ? (
          <Row>
            <GhostBtn onClick={() => { const s = scoreQuiz(quiz, answers); setQuizResult(`Score: ${s.correct}/${s.total}. Answers: ${quiz.map((q) => q.answer).join(", ")}`); }}>Mark quiz</GhostBtn>
          </Row>
        ) : null}
        {quizResult ? <Note>{quizResult}</Note> : null}
      </Section>

      <Section id="news" title="News presets + podcast briefing" hint="One tap for headlines — no key, no setup. RSS with sources; briefing spoken by on-phone TTS. No voice cloning.">
        <Row>
          {NEWS_PRESETS.map((f) => (
            <Btn key={f.id} onClick={() => void run(async () => {
              try {
                const preset = await fetchNewsPreset(f.id, confirmed);
                setNews(preset.length ? preset : await fetchNews(f.url, confirmed));
              } catch {
                setNews(await fetchNews(f.url, confirmed));
              }
            })}>{f.name}</Btn>
          ))}
        </Row>
        <ul style={{ fontSize: 14, paddingInlineStart: 18 }}>
          {news.slice(0, 8).map((n) => (
            <li key={n.link} style={{ marginBottom: 6 }}>
              <a href={n.link} target="_blank" rel="noreferrer">{n.title}</a>
              <div style={{ opacity: 0.8 }}>{n.summary}</div>
            </li>
          ))}
        </ul>
        <Row>
          <Btn onClick={() => void run(async () => {
            const sections = [
              { heading: "Goals", body: goals.filter((g) => !g.done).map((g) => `${g.title}, ${g.progress} percent`).join(". ") || "No open goals." },
              { heading: "Scheduled", body: dueJobs().map((j) => j.name).join(", ") || `Nothing due. ${listJobs().length} jobs scheduled.` },
              { heading: "Headlines", body: news.slice(0, 3).map((n) => n.title).join(". ") || "Fetch news first for headlines." },
            ];
            for (const line of podcastScript("Morning briefing", sections)) await speak(line);
          })}>Play podcast briefing</Btn>
          <GhostBtn onClick={() => void stopSpeaking()}>Stop</GhostBtn>
          <GhostBtn onClick={() => setStatus(dueJobs().map((j) => runJob(j.id)).join(" · ") || "Nothing due.")}>Run due jobs</GhostBtn>
        </Row>
      </Section>
      {status ? <Note>{status}</Note> : null}
    </Grid>
  );
}
