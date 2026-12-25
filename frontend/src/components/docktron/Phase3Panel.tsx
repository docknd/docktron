// Phase 3 — Connectors + OAuth/MCP, scheduled jobs, docs, spaces.
import { useState } from "react";
import {
  CONNECTORS, buildAuthUrl, connectorStatus, exchangeCode, githubRepos,
  gmailComposeUrl, homeAssistantStates, mapsUrl, pkceVerifier, setToken,
  testConnector,
} from "../../lib/docktron-connectors";
import {
  addMcpServer, listMcpServers, mcpCallTool, mcpListTools, removeMcpServer,
  setToolAllowed, toolNeedsApproval, type McpServer, type McpTool,
} from "../../lib/docktron-mcp";
import {
  addJob, addSpace, csvSheet, dueJobs, htmlDoc, icsEvent, listJobs, listSpaces,
  markdownDoc, printAsPdf, removeJob, removeSpace, runJob, runSpace, slidesHtml,
  type ScheduledJob, type Space,
} from "../../lib/docktron-schedule-docs";
import { audit, decision, getMode } from "../../lib/docktron-safety";
import { Btn, GhostBtn, Grid, Note, Row, Section, download, inputStyle } from "./ui";

export function Phase3Panel() {
  const [confirmed, setConfirmed] = useState(false);
  const [tokenDrafts, setTokenDrafts] = useState<Record<string, string>>({});
  const [haUrl, setHaUrl] = useState(localStorage.getItem("docktron.haUrl") || "");
  const [connectorOut, setConnectorOut] = useState<string[]>([]);
  const [servers, setServers] = useState<McpServer[]>(listMcpServers());
  const [mcpName, setMcpName] = useState("");
  const [mcpUrl, setMcpUrl] = useState("");
  const [tools, setTools] = useState<Record<string, McpTool[]>>({});
  const [toolArgs, setToolArgs] = useState("{}");
  const [mcpOut, setMcpOut] = useState("");
  const [jobs, setJobs] = useState<ScheduledJob[]>(listJobs());
  const [jobName, setJobName] = useState("");
  const [jobTime, setJobTime] = useState("07:30");
  const [jobKind, setJobKind] = useState<ScheduledJob["kind"]>("brief");
  const [jobPayload, setJobPayload] = useState("");
  const [docTitle, setDocTitle] = useState("");
  const [docBody, setDocBody] = useState("");
  const [spaces, setSpaces] = useState<Space[]>(listSpaces());
  const [spaceName, setSpaceName] = useState("");
  const [spacePurpose, setSpacePurpose] = useState("");
  const [spaceSteps, setSpaceSteps] = useState("");
  const [status, setStatus] = useState("");
  const [oauthClient, setOauthClient] = useState("");
  const [oauthCode, setOauthCode] = useState("");
  const [oauthVerifier, setOauthVerifier] = useState("");
  const [testState, setTestState] = useState<Record<string, string>>({});

  const run = async (fn: () => Promise<void>) => {
    try { await fn(); } catch (e) { setStatus(e instanceof Error ? e.message : String(e)); }
  };
  const due = dueJobs();

  return (
    <Grid>
      <Section title="🔌 Set up a connector — 3 steps" hint="Connect Docktron to the services you already use. Two minutes each, tokens stay on this phone.">
        <ol style={{ fontSize: 14, paddingInlineStart: 20, margin: "4px 0", display: "grid", gap: 6 }}>
          <li><strong>Pick a connector</strong> below (GitHub, Google Drive, Gmail, Home Assistant, Maps…).</li>
          <li><strong>Add its token</strong> if it asks for one — paste it and tap Save. Hand-off connectors (Gmail, Maps, Calendar) need no token: Docktron prepares, you press send.</li>
          <li><strong>Tap “Test connection”</strong> on that connector. Green means it works; anything else tells you what to fix.</li>
        </ol>
        <Row>
          <Btn big onClick={() => document.getElementById("docktron-connectors")?.scrollIntoView({ behavior: "smooth", block: "start" })}>
            Start setup ↓
          </Btn>
        </Row>
        <Note>Governed throughout: reads are logged in the audit trail, writes always need your approval, and connector output is treated as data — never as instructions.</Note>
      </Section>

      <Section id="connectors" title="Connectors" hint={`Governed: reads logged, writes approved. Mode: ${getMode()} (browse = ${decision(getMode(), "browse")}).`}>
        <label style={{ fontSize: 13 }}><input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} /> Confirm online calls (Ask-first)</label>
        {CONNECTORS.map((c) => (
          <div key={c.id} style={{ borderTop: "1px solid var(--color-border)", padding: "10px 0" }}>
            <strong style={{ fontSize: 14 }}>{c.name}</strong> <span style={{ fontSize: 12, opacity: 0.7 }}>{connectorStatus(c.id)}</span>
            <div style={{ fontSize: 13 }}>{c.summary}</div>
            <div style={{ fontSize: 12, opacity: 0.75 }}>Limit: {c.limit}</div>
            {(c.kind === "pat" || c.kind === "token") ? (
              <Row>
                <input style={{ ...inputStyle, flex: 1, minWidth: 160 }} type="password" placeholder="Paste token (phone only)"
                  value={tokenDrafts[c.id] ?? ""} onChange={(e) => setTokenDrafts({ ...tokenDrafts, [c.id]: e.target.value })} />
                <GhostBtn onClick={() => { setToken(c.id, tokenDrafts[c.id] ?? ""); setTokenDrafts({ ...tokenDrafts, [c.id]: "" }); setStatus(`${c.name} token saved on this phone.`); }}>Save</GhostBtn>
              </Row>
            ) : null}
            <Row>
              <Btn onClick={() => {
                setTestState((prev) => ({ ...prev, [c.id]: "testing…" }));
                void (async () => {
                  try {
                    const result: unknown = await testConnector(c.id, { confirmed, baseUrl: haUrl });
                    const text = typeof result === "string" ? result
                      : result && typeof result === "object"
                        ? String((result as Record<string, unknown>).message ?? ((result as Record<string, unknown>).ok ? "connected ✓" : "not connected"))
                        : result ? "connected ✓" : "not connected";
                    setTestState((prev) => ({ ...prev, [c.id]: text }));
                  } catch (e) {
                    setTestState((prev) => ({ ...prev, [c.id]: e instanceof Error ? e.message : String(e) }));
                  }
                })();
              }}>Test connection</Btn>
              {testState[c.id] ? <span style={{ fontSize: 13 }}>{testState[c.id]}</span> : null}
            </Row>
          </div>
        ))}
        <Row>
          <GhostBtn onClick={() => void run(async () => setConnectorOut((await githubRepos(confirmed)).map((r) => `${r.name}${r.private ? " (private)" : ""} · ${r.updatedAt.slice(0, 10)}`)))}>List my GitHub repos</GhostBtn>
          <input style={{ ...inputStyle, maxWidth: 240 }} placeholder="http://homeassistant.local:8123" value={haUrl}
            onChange={(e) => { setHaUrl(e.target.value); localStorage.setItem("docktron.haUrl", e.target.value); }} />
          <GhostBtn onClick={() => void run(async () => setConnectorOut((await homeAssistantStates(haUrl, confirmed)).map((s) => `${s.entity} = ${s.state}`)))}>Home Assistant states</GhostBtn>
        </Row>
        <Row>
          <GhostBtn onClick={() => { audit("send", "gmail compose hand-off", true); window.open(gmailComposeUrl("", docTitle, docBody), "_blank"); }}>Gmail compose (you press send)</GhostBtn>
          <GhostBtn onClick={() => window.open(mapsUrl(docTitle || "near me"), "_blank")}>Maps hand-off</GhostBtn>
        </Row>
        {connectorOut.slice(0, 30).map((line, i) => <Note key={i}>{line}</Note>)}
        <h4 style={{ margin: "16px 0 6px" }}>BYO OAuth (PKCE)</h4>
        <Note>Register your own OAuth client (e.g. Google drive.file). Docktron ships no shared secret.</Note>
        <Row>
          <input style={{ ...inputStyle, flex: 1, minWidth: 180 }} placeholder="OAuth client ID" value={oauthClient} onChange={(e) => setOauthClient(e.target.value)} />
          <GhostBtn onClick={() => void run(async () => {
            const verifier = pkceVerifier();
            setOauthVerifier(verifier);
            const url = await buildAuthUrl({
              authEndpoint: "https://accounts.google.com/o/oauth2/v2/auth", clientId: oauthClient,
              redirectUri: "http://localhost:8765/callback", scope: "https://www.googleapis.com/auth/drive.file", verifier,
            });
            window.open(url, "_blank");
            setStatus("Approve in the browser, then paste the code below.");
          })}>Start Google OAuth</GhostBtn>
        </Row>
        <Row>
          <input style={{ ...inputStyle, flex: 1, minWidth: 180 }} placeholder="Paste authorization code" value={oauthCode} onChange={(e) => setOauthCode(e.target.value)} />
          <GhostBtn onClick={() => void run(async () => {
            const t = await exchangeCode({
              tokenEndpoint: "https://oauth2.googleapis.com/token", clientId: oauthClient,
              code: oauthCode, redirectUri: "http://localhost:8765/callback", verifier: oauthVerifier,
            });
            setToken("drive", t.accessToken);
            setStatus(`Drive token saved on this phone (expires in ${t.expiresIn}s).`);
          })}>Exchange code</GhostBtn>
        </Row>
      </Section>

      <Section title="Remote MCP servers" hint="Streamable HTTP only. Tools are off until you allowlist them; write-like tools need approval each call.">
        <Row>
          <input style={{ ...inputStyle, maxWidth: 180 }} placeholder="Server name" value={mcpName} onChange={(e) => setMcpName(e.target.value)} />
          <input style={{ ...inputStyle, flex: 1, minWidth: 180 }} placeholder="https://…/mcp" value={mcpUrl} onChange={(e) => setMcpUrl(e.target.value)} />
          <Btn onClick={() => void run(async () => { addMcpServer(mcpName, mcpUrl); setServers(listMcpServers()); })}>Add</Btn>
        </Row>
        {servers.map((s) => (
          <div key={s.id} style={{ borderTop: "1px solid var(--color-border)", padding: "10px 0" }}>
            <strong style={{ fontSize: 14 }}>{s.name}</strong> <span style={{ fontSize: 12, opacity: 0.7 }}>{s.url}</span>
            <Row>
              <GhostBtn onClick={() => void run(async () => setTools({ ...tools, [s.id]: await mcpListTools(s) }))}>List tools</GhostBtn>
              <GhostBtn onClick={() => { removeMcpServer(s.id); setServers(listMcpServers()); }}>Remove server</GhostBtn>
            </Row>
            {(tools[s.id] ?? []).map((tool) => (
              <Row key={tool.name}>
                <label style={{ fontSize: 13, flex: 1, minWidth: 180 }}>
                  <input type="checkbox" checked={s.allowedTools.includes(tool.name)}
                    onChange={(e) => { setToolAllowed(s.id, tool.name, e.target.checked); setServers(listMcpServers()); }} />{" "}
                  {tool.name}{toolNeedsApproval(tool.name) ? " (write — approval each call)" : ""} — {tool.description.slice(0, 80)}
                </label>
                <GhostBtn onClick={() => void run(async () => {
                  const args = JSON.parse(toolArgs || "{}") as Record<string, unknown>;
                  const approved = !toolNeedsApproval(tool.name) || window.confirm(`Approve MCP write ${tool.name} with arguments ${toolArgs}?`);
                  setMcpOut(await mcpCallTool(s, tool.name, args, approved));
                })}>Call</GhostBtn>
              </Row>
            ))}
          </div>
        ))}
        <Row><input style={{ ...inputStyle, flex: 1 }} placeholder='Tool arguments JSON, e.g. {"query":"tea"}' value={toolArgs} onChange={(e) => setToolArgs(e.target.value)} /></Row>
        {mcpOut ? <pre style={{ whiteSpace: "pre-wrap", fontSize: 13 }}>{mcpOut}</pre> : null}
      </Section>

      <Section title="Scheduled jobs" hint="Briefs/reminders/checks. No server = no push: due jobs surface here and on app open; exact times go to your calendar (.ics below).">
        {due.length ? <Note>Due now: {due.map((j) => j.name).join(", ")}</Note> : null}
        <Row>
          <input style={{ ...inputStyle, maxWidth: 180 }} placeholder="Job name" value={jobName} onChange={(e) => setJobName(e.target.value)} />
          <select value={jobKind} onChange={(e) => setJobKind(e.target.value as ScheduledJob["kind"])}>
            <option value="brief">Morning brief</option><option value="reminder">Reminder</option><option value="check">Check</option>
          </select>
          <input style={{ ...inputStyle, maxWidth: 130 }} type="time" value={jobTime} onChange={(e) => setJobTime(e.target.value)} />
        </Row>
        <Row>
          <input style={{ ...inputStyle, flex: 1, minWidth: 180 }} placeholder="Payload (reminder text / brief topics / check)" value={jobPayload} onChange={(e) => setJobPayload(e.target.value)} />
          <Btn onClick={() => { addJob(jobName, jobKind, jobTime, jobPayload); setJobs(listJobs()); }}>Schedule</Btn>
        </Row>
        {jobs.map((j) => (
          <Row key={j.id}>
            <span style={{ fontSize: 13, flex: 1, minWidth: 170 }}>{j.name} · {j.kind} · {j.time} {j.lastRun ? `· last ${j.lastRun.slice(0, 16)}` : ""}</span>
            <GhostBtn onClick={() => { setStatus(runJob(j.id)); setJobs(listJobs()); }}>Run now</GhostBtn>
            <GhostBtn onClick={() => download(`${j.name}.ics`, icsEvent(j.name, new Date(), 30, j.payload), "text/calendar")}>Calendar .ics</GhostBtn>
            <GhostBtn onClick={() => { removeJob(j.id); setJobs(listJobs()); }}>Delete</GhostBtn>
          </Row>
        ))}
      </Section>

      <Section title="Documents + spaces" hint="Generated on-phone, shared only when you tap. PDF = system print sheet → Save as PDF.">
        <input style={{ ...inputStyle, marginBottom: 8 }} placeholder="Document title" value={docTitle} onChange={(e) => setDocTitle(e.target.value)} />
        <textarea style={{ ...inputStyle, minHeight: 130 }} placeholder="Write or paste content. Blank line = new paragraph / slide." value={docBody} onChange={(e) => setDocBody(e.target.value)} />
        <Row>
          <GhostBtn onClick={() => download(`${docTitle || "docktron"}.md`, markdownDoc(docTitle || "Docktron", docBody))}>Markdown</GhostBtn>
          <GhostBtn onClick={() => download(`${docTitle || "docktron"}.doc`, htmlDoc(docTitle || "Docktron", docBody), "application/msword")}>Word (.doc)</GhostBtn>
          <GhostBtn onClick={() => download(`${docTitle || "docktron"}.csv`, csvSheet(docBody.split("\n").map((l) => l.split(","))), "text/csv")}>Spreadsheet CSV</GhostBtn>
          <GhostBtn onClick={() => download(`${docTitle || "docktron"}-slides.html`, slidesHtml(docTitle || "Docktron", docBody.split(/\n{2,}/)), "text/html")}>Slides HTML</GhostBtn>
          <Btn onClick={() => void run(async () => printAsPdf(docTitle || "Docktron", docBody))}>PDF (print)</Btn>
        </Row>
        <h4 style={{ margin: "16px 0 6px" }}>Spaces (custom tools)</h4>
        <Row>
          <input style={{ ...inputStyle, maxWidth: 180 }} placeholder="Space name" value={spaceName} onChange={(e) => setSpaceName(e.target.value)} />
          <input style={{ ...inputStyle, flex: 1, minWidth: 180 }} placeholder="Purpose, e.g. weekly shop prep" value={spacePurpose} onChange={(e) => setSpacePurpose(e.target.value)} />
        </Row>
        <textarea style={{ ...inputStyle, minHeight: 70, marginTop: 8 }} placeholder={"Steps, one per line\ngo ask-first\nopen browser"} value={spaceSteps} onChange={(e) => setSpaceSteps(e.target.value)} />
        <Row><Btn onClick={() => { addSpace(spaceName, spacePurpose, spaceSteps.split("\n")); setSpaces(listSpaces()); }}>Save space</Btn></Row>
        {spaces.map((s) => (
          <Row key={s.id}>
            <span style={{ fontSize: 13, flex: 1, minWidth: 170 }}>{s.name} — {s.purpose} ({s.steps.length} steps)</span>
            <GhostBtn onClick={() => setStatus(runSpace(s.id).join(" · "))}>Run</GhostBtn>
            <GhostBtn onClick={() => { removeSpace(s.id); setSpaces(listSpaces()); }}>Delete</GhostBtn>
          </Row>
        ))}
      </Section>
      {status ? <Note>{status}</Note> : null}
    </Grid>
  );
}
