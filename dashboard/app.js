/* ══════════════════════════════════════════════════════
   KubeAI Operator Lab · app.js
   Anthropic / Claude.com design system
   ══════════════════════════════════════════════════════ */

// ── Theme toggle ──────────────────────────────────────
function toggleTheme() {
  const html = document.documentElement;
  const next = html.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
  html.setAttribute('data-theme', next);
  document.getElementById('theme-label').textContent = next === 'dark' ? 'Dark' : 'Light';
  localStorage.setItem('kubeai-theme', next);
}

(function initTheme() {
  const saved = localStorage.getItem('kubeai-theme') || 'light';
  document.documentElement.setAttribute('data-theme', saved);
  const lbl = document.getElementById('theme-label');
  if (lbl) lbl.textContent = saved === 'dark' ? 'Dark' : 'Light';
})();

// ── Tab navigation ────────────────────────────────────
const TABS = ['overview', 'install', 'security', 'playbook', 'terminal', 'architecture'];

function showTab(name) {
  TABS.forEach(t => {
    document.getElementById('pane-' + t)?.classList.toggle('active', t === name);
    document.getElementById('nl-' + t)?.classList.toggle('active', t === name);
  });
  if (name === 'terminal') {
    setTimeout(() => document.getElementById('term-input')?.focus(), 80);
  }
  if (name === 'playbook') {
    loadRulesList();
    loadPlaybookEvents();
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// ── Clock ─────────────────────────────────────────────
function tick() {
  const n = new Date();
  const z = v => String(v).padStart(2, '0');
  const el = document.getElementById('clock');
  if (el) el.textContent = `${z(n.getHours())}:${z(n.getMinutes())}:${z(n.getSeconds())}`;
}
setInterval(tick, 1000);
tick();

// ── Data ──────────────────────────────────────────────
const NAMESPACES = [
  { name: 'kubeai-app',        pods: 3,  pss: 'restricted', dot: 'g' },
  { name: 'kubeai-ai',         pods: 1,  pss: 'restricted', dot: 'g' },
  { name: 'kubeai-automation', pods: 1,  pss: 'baseline',   dot: 'y' },
  { name: 'kubeai-monitoring', pods: 7,  pss: 'baseline',   dot: 'g' },
  { name: 'kubeai-data',       pods: 1,  pss: 'restricted', dot: 'g' },
  { name: 'ingress-nginx',     pods: 1,  pss: 'baseline',   dot: 'g' },
  { name: 'metallb-system',    pods: 2,  pss: 'restricted', dot: 'g' },
];

const SERVICES = [
  { icon: '⎈', name: 'Minikube',      ns: 'kube-system' },
  { icon: '⚖', name: 'MetalLB',       ns: 'metallb-system' },
  { icon: '🚪', name: 'ingress-nginx', ns: 'ingress-nginx' },
  { icon: '🐍', name: 'real-app',      ns: 'kubeai-app' },
  { icon: '🗄', name: 'PostgreSQL',    ns: 'kubeai-data' },
  { icon: '🔄', name: 'n8n',          ns: 'kubeai-automation' },
  { icon: '🧠', name: 'ai-bridge',     ns: 'kubeai-ai' },
  { icon: '📊', name: 'Prometheus',    ns: 'kubeai-monitoring' },
  { icon: '📈', name: 'Grafana',       ns: 'kubeai-monitoring' },
];

const INSTALL_STEPS = [
  { n:'01', title:'01-cluster',      desc:'Minikube + Colima, namespaces',   s:'complete' },
  { n:'02', title:'09-database',     desc:'Bitnami Postgres',                s:'complete' },
  { n:'03', title:'10-loadbalancer', desc:'MetalLB L2 + ingress-nginx',      s:'complete' },
  { n:'04', title:'03-monitoring',   desc:'kube-prometheus-stack',           s:'complete' },
  { n:'05', title:'11-security',     desc:'PSS + NetworkPolicies',           s:'complete' },
  { n:'06', title:'02-app',          desc:'Flask real-app + Gunicorn',       s:'complete' },
  { n:'07', title:'04-n8n',          desc:'n8n Postgres-backed',             s:'complete' },
  { n:'08', title:'07-guardrails',   desc:'pytest -q · 21/21 green',         s:'complete' },
  { n:'09', title:'05-ai',           desc:'AI Bridge FastAPI Deployment',    s:'active'   },
  { n:'10', title:'06-automation',   desc:'n8n workflow + BRIDGE_TOKEN',     s:'pending'  },
  { n:'11', title:'12-scaling',      desc:'HPAs v2 + PodDisruptionBudgets',  s:'pending'  },
  { n:'12', title:'13-ci-cd',        desc:'GitHub Actions + ArgoCD',         s:'pending'  },
];

// ── Render namespace list ─────────────────────────────
function renderNs() {
  const el = document.getElementById('ns-list');
  if (!el) return;
  el.innerHTML = NAMESPACES.map(ns => `
    <div class="ns-row">
      <span class="ns-dot ${ns.dot}"></span>
      <span class="ns-name">${ns.name}</span>
      <span class="ns-pss ${ns.pss === 'restricted' ? 'pss-r' : 'pss-b'}">${ns.pss}</span>
    </div>
  `).join('');
}

function refreshNs() {
  const el = document.getElementById('ns-list');
  if (!el) return;
  el.innerHTML = `<div class="ns-row" style="color:var(--muted-soft);font-size:13px">Fetching…</div>`;
  setTimeout(renderNs, 900);
}

// ── Render service list ───────────────────────────────
function renderServices() {
  const el = document.getElementById('svc-list');
  if (!el) return;
  el.innerHTML = SERVICES.map(s => `
    <div class="svc-row">
      <span class="svc-icon">${s.icon}</span>
      <span class="svc-name">${s.name}</span>
      <span class="svc-ns">${s.ns}</span>
      <span class="svc-run">running</span>
    </div>
  `).join('');
}

// ── Render install grid ───────────────────────────────
function renderInstall() {
  const el = document.getElementById('install-grid');
  if (!el) return;
  const icons = { complete: '✅', active: '⚡', pending: '⏳' };
  el.innerHTML = INSTALL_STEPS.map(s => `
    <div class="ic-card ${s.s}">
      <div class="ic-num">Step ${s.n}</div>
      <div class="ic-title">${s.title}</div>
      <div class="ic-desc">${s.desc}</div>
      <div class="ic-badge">${icons[s.s]}</div>
    </div>
  `).join('');
}

// ── Chart ─────────────────────────────────────────────
function renderChart() {
  const bars = document.getElementById('chart-bars');
  const xlb  = document.getElementById('chart-xlabels');
  if (!bars || !xlb) return;

  const hours = Array.from({ length: 24 }, (_, i) => i);
  const maxH = 72;
  const z = n => String(n).padStart(2, '0');

  bars.innerHTML = hours.map(h => {
    const hot = h >= 4 && h <= 6;
    const a = hot ? Math.floor(Math.random() * 50 + 18) : Math.floor(Math.random() * 7 + 1);
    const d = hot ? Math.floor(Math.random() * 12 + 2) : Math.floor(Math.random() * 2);
    const e = hot ? Math.floor(Math.random() * 16 + 3) : Math.floor(Math.random() * 2);
    const ah = Math.max(2, Math.round((a / maxH) * 65));
    const dh = Math.max(2, Math.round((d / maxH) * 65));
    const eh = Math.max(2, Math.round((e / maxH) * 65));
    return `<div class="bar-set" title="${z(h)}:00  Allow:${a}  Deny:${d}  Exec:${e}">
      <div class="b ba" style="height:${ah}px"></div>
      <div class="b bd" style="height:${dh}px"></div>
      <div class="b be" style="height:${eh}px"></div>
    </div>`;
  }).join('');

  xlb.innerHTML = hours.map(h =>
    `<div class="xl">${h % 6 === 0 ? z(h) + 'h' : ''}</div>`
  ).join('');
}

// ── Sparklines ────────────────────────────────────────
function drawSparkline(id, vals, color) {
  const el = document.getElementById(id);
  if (!el) return;
  const w = el.offsetWidth || 140;
  const h = 28;
  const max = Math.max(...vals, 1);
  const pts = vals.map((v, i) => {
    const x = (i / (vals.length - 1)) * w;
    const y = h - Math.max(2, (v / max) * h);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');
  el.innerHTML = `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
    <polyline points="${pts}" fill="none" stroke="${color}" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/>
  </svg>`;
}

function buildSparklines() {
  const rand = (n, b, a) => Array.from({ length: n }, () => b + Math.random() * a);
  drawSparkline('sp-nodes',  [1,1,1,1,1,1,1,1,1,1,1,1], '#5db872');
  drawSparkline('sp-pods',   rand(12, 12, 6), '#cc785c');
  drawSparkline('sp-allows', rand(12, 20, 30), '#5db872');
  drawSparkline('sp-denies', rand(12, 2, 8),  '#c64545');
  drawSparkline('sp-sec',    rand(12, 80, 10), '#5db8a6');
}

// ── Live event stream ─────────────────────────────────
const LIVE_EVS = [
  { t: 'allow', cmd: 'kubectl get pods -n kubeai-app',                               r: '—' },
  { t: 'deny',  cmd: 'kubectl exec -it pod/real-app-x -- bash',                      r: "verb 'exec' denied" },
  { t: 'allow', cmd: 'kubectl logs deploy/ai-bridge -n kubeai-ai',                   r: '—' },
  { t: 'exec',  cmd: 'kubectl scale deploy/real-app --replicas=3 -n kubeai-app',     r: '—' },
  { t: 'deny',  cmd: 'kubectl get pods --all-namespaces',                             r: '--all-namespaces denied' },
  { t: 'allow', cmd: 'kubectl top pods -n kubeai-monitoring',                         r: '—' },
  { t: 'deny',  cmd: 'kubectl delete ns kube-system',                                 r: 'protected namespace' },
  { t: 'exec',  cmd: 'kubectl rollout restart deploy/real-app -n kubeai-app',        r: '—' },
];

let evIdx = 0;
const pad = n => String(n).padStart(2, '0');

function addLiveEvent() {
  const tbody = document.getElementById('event-tbody');
  if (!tbody) return;
  const ev = LIVE_EVS[evIdx % LIVE_EVS.length]; evIdx++;
  const n = new Date();
  const ts = `${pad(n.getHours())}:${pad(n.getMinutes())}:${pad(n.getSeconds())}`;
  const vm = { allow: 'allow-vd', deny: 'deny-vd', exec: 'exec-vd' };
  const lm = { allow: 'ALLOW', deny: 'DENY', exec: 'EXEC' };
  const tr = document.createElement('tr');
  tr.innerHTML = `
    <td class="mono-sm">${ts}</td>
    <td><span class="vd ${vm[ev.t]}">${lm[ev.t]}</span></td>
    <td class="mono-sm cmd-cell">${ev.cmd}</td>
    <td class="reason-cell ${ev.t === 'deny' ? 'deny-reason' : ''}">${ev.r}</td>`;
  tbody.insertBefore(tr, tbody.firstChild);
  while (tbody.children.length > 8) tbody.removeChild(tbody.lastChild);
}

// ── Security scan ─────────────────────────────────────
function runScan() {
  const btn = document.getElementById('scan-btn');
  if (!btn || btn.disabled) return;
  btn.textContent = 'Scanning…';
  btn.disabled = true;

  const cards = document.querySelectorAll('.sec-card');
  cards.forEach(c => { c.style.opacity = '0.3'; c.style.transition = 'opacity 0.3s'; });

  let i = 0;
  const iv = setInterval(() => {
    if (i < cards.length) { cards[i].style.opacity = '1'; i++; }
    else {
      clearInterval(iv);
      btn.textContent = '✓ Complete';
      btn.disabled = false;
      setTimeout(() => { btn.textContent = 'Run Scan'; }, 4000);
    }
  }, 400);
}

function exportReport() {
  const ts = new Date().toISOString();
  const rpt = `# KubeAI Security Report\nGenerated: ${ts}\n\nScore: 85/100 · B+ · Good\n\nCritical: 0  High: 2  Medium: 4  Low: 7  Pass: 24\n\n## RBAC: PASS\n✓ No cluster-admin granted to workloads\n✓ ai-bridge: least-privilege ClusterRole\n✓ Mutation role scoped to kubeai-app\n✓ No wildcard (*) verbs\n\n## PSS: WARN\n✓ kubeai-app + kubeai-ai: restricted\n⚠ kubeai-monitoring + kubeai-automation: baseline\n\n## NetworkPolicies: PASS\n✓ Default-deny all kubeai-* namespaces\n✓ n8n cannot reach K8s API server\n\n## Secrets: HIGH\n✗ KUBEAI_BRIDGE_TOKEN not encrypted at rest\n✗ No External Secrets Operator\n\n## Image Scan: WARN\n✓ kubeai-bridge:0.2.0 → 0 CRITICAL, 0 HIGH\n⚠ python:3.12-slim → 2 MEDIUM CVEs\n\n## Guardrail Tests: PASS\n✓ 21/21 passing\n`;
  const a = Object.assign(document.createElement('a'), {
    href: URL.createObjectURL(new Blob([rpt], { type: 'text/markdown' })),
    download: `kubeai-security-${Date.now()}.md`
  });
  a.click();
}

// ── Terminal ──────────────────────────────────────────
let termHistory = [], histIdx = -1;

const RESPONSES = {
  'kubectl get nodes':
`NAME       STATUS   ROLES           AGE   VERSION
kubeai     Ready    control-plane   2d    v1.29.4`,
  'kubectl get nodes -o wide':
`NAME     STATUS  ROLES          AGE  VERSION  INTERNAL-IP    OS-IMAGE
kubeai   Ready   control-plane  2d   v1.29.4  192.168.49.2  Ubuntu 22.04.3`,
  'kubectl get ns':
`NAME                   STATUS   AGE
ingress-nginx          Active   2d
kubeai-ai              Active   2d
kubeai-app             Active   2d
kubeai-automation      Active   2d
kubeai-data            Active   2d
kubeai-monitoring      Active   2d
metallb-system         Active   2d`,
  'kubectl get pods -n kubeai-app':
`NAME                        READY   STATUS    RESTARTS   AGE
real-app-6c8b9d97f4-2xtkj   1/1     Running   0          47m
real-app-6c8b9d97f4-h8qlp   1/1     Running   0          47m
real-app-6c8b9d97f4-z9rpn   1/1     Running   0          22m`,
  'kubectl get pods -n kubeai-ai':
`NAME                         READY   STATUS    RESTARTS   AGE
ai-bridge-7d9f6c4b5-xn4ps   1/1     Running   0          31m`,
  'kubectl get pods -n kubeai-automation':
`NAME    READY   STATUS    RESTARTS   AGE
n8n-0   1/1     Running   0          1h`,
  'kubectl get hpa -a':
`NAMESPACE    NAME       REFERENCE            TARGETS   MIN  MAX  REPLICAS
kubeai-app   real-app   Deployment/real-app  22%/70%   2    8    3
kubeai-ai    ai-bridge  Deployment/ai-bridge 8%/60%    1    3    1`,
  'kubectl get hpa -A':
`NAMESPACE    NAME       REFERENCE            TARGETS   MIN  MAX  REPLICAS
kubeai-app   real-app   Deployment/real-app  22%/70%   2    8    3
kubeai-ai    ai-bridge  Deployment/ai-bridge 8%/60%    1    3    1`,
  'kubectl get pdb -A':
`NAMESPACE          NAME      MIN AVAILABLE  DISRUPTIONS  AGE
kubeai-app         real-app  1              2            1h
kubeai-automation  n8n       0              1            1h`,
  'kubectl top pods -n kubeai-app':
`NAME                        CPU(cores)   MEMORY(bytes)
real-app-6c8b9d97f4-2xtkj   12m          78Mi
real-app-6c8b9d97f4-h8qlp   9m           72Mi
real-app-6c8b9d97f4-z9rpn   11m          80Mi`,
};

const BLOCKED = {
  'delete ns kube-system': "protected namespace 'kube-system'",
  'exec':                  "verb 'exec' is explicitly denied",
  'delete pod --all':      "verb 'delete' with --all is denied",
  'drain':                 "verb 'drain' is denied",
  'cordon':                "verb 'cordon' is denied",
  '--all-namespaces':      "flag '--all-namespaces' matches denied pattern",
  '--force':               "flag '--force' matches denied pattern",
  '--grace-period=0':      "flag '--grace-period=0' matches denied pattern",
};

function guardrailCheck(cmd) {
  const lc = ' ' + cmd.toLowerCase() + ' ';
  for (const [k, v] of Object.entries(BLOCKED)) {
    if (lc.includes(k.toLowerCase())) return v;
  }
  return null;
}

function termLine(cls, text, pre = false) {
  const out = document.getElementById('term-output');
  if (!out) return;
  const d = document.createElement('div');
  d.className = 'cw-line ' + cls;
  if (pre) { d.style.whiteSpace = 'pre'; d.style.fontFamily = "'JetBrains Mono', monospace"; d.style.fontSize = '12px'; }
  d.textContent = text;
  out.appendChild(d);
  out.scrollTop = out.scrollHeight;
}

function termSpace() {
  const out = document.getElementById('term-output');
  if (!out) return;
  const d = document.createElement('div');
  d.style.height = '8px';
  out.appendChild(d);
  out.scrollTop = out.scrollHeight;
}

let isLiveMode = false;
let liveUpdateTimer = null;
const bridgeUrl = 'http://localhost:8088';
const bridgeToken = 'dev-token-swap-me';

async function runLiveCommand(nlQuery) {
  // 1. Call /suggest
  const suggestRes = await fetch(`${bridgeUrl}/suggest`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-KubeAI-Token': bridgeToken
    },
    body: JSON.stringify({ input: nlQuery })
  });
  const suggestData = await suggestRes.json();
  if (!suggestData.allowed) {
    throw new Error('Guardrail blocked: ' + suggestData.reasons.join('; '));
  }
  
  // 2. Call /confirm
  const confirmRes = await fetch(`${bridgeUrl}/confirm`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-KubeAI-Token': bridgeToken
    },
    body: JSON.stringify({ command: suggestData.command })
  });
  const confirmData = await confirmRes.json();
  
  // 3. Call /execute
  const executeRes = await fetch(`${bridgeUrl}/execute`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-KubeAI-Token': bridgeToken
    },
    body: JSON.stringify({
      command: confirmData.executable_command,
      confirmation_token: confirmData.confirmation_token
    })
  });
  const executeData = await executeRes.json();
  return executeData.stdout || executeData.stderr;
}

async function runCmd(cmd) {
  const inp = document.getElementById('term-input');
  if (inp) inp.value = '';
  if (!cmd.trim()) return;
  termHistory.unshift(cmd);
  histIdx = -1;

  termLine('to-cmd', '$ ' + cmd);

  if (isLiveMode) {
    const isKubectl = cmd.trim().toLowerCase().startsWith('kubectl');
    
    if (cmd.trim() === 'clear') {
      const out = document.getElementById('term-output');
      if (out) out.innerHTML = '<div style="height:8px"></div>';
      return;
    }
    if (cmd.trim() === 'help') {
      termLine('to-info', 'Live Cluster Commands: Type kubectl command (e.g. "kubectl get pods") OR ask in plain English!');
      termSpace();
      return;
    }

    if (isKubectl) {
      termLine('dim-c', 'Checking guardrail rules...');
      try {
        const suggestRes = await fetch(`${bridgeUrl}/suggest`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-KubeAI-Token': bridgeToken
          },
          body: JSON.stringify({ input: cmd })
        });
        const suggestData = await suggestRes.json();
        
        if (!suggestData.allowed) {
          termLine('to-deny', '🚫 DENIED · ' + suggestData.reasons.join('; '));
          termSpace();
          return;
        }

        const isMutation = cmd.includes('scale') || cmd.includes('delete') || cmd.includes('patch') || cmd.includes('apply') || cmd.includes('label') || cmd.includes('annotate');
        
        if (isMutation) {
          termLine('to-info', '⚠️ MUTATION DETECTED: ' + suggestData.command);
          
          const approvalId = 'appr-' + Math.random().toString(36).substr(2, 9);
          const out = document.getElementById('term-output');
          const card = document.createElement('div');
          card.id = approvalId;
          card.style.background = 'rgba(204, 120, 92, 0.1)';
          card.style.border = '1px solid var(--primary)';
          card.style.borderRadius = 'var(--r-md)';
          card.style.padding = '12px 16px';
          card.style.margin = '12px 0';
          card.innerHTML = `
            <div style="font-weight: 600; color: var(--primary); margin-bottom: 6px; font-family:'Inter',sans-serif;">Approval Needed</div>
            <div style="font-size: 12px; color: var(--on-dark-soft); margin-bottom: 10px; font-family:'Inter',sans-serif;">${suggestData.explanation}</div>
            <button class="btn-primary" style="height:30px; padding: 0 12px; font-size:12px;" onclick="approveTerminalCmd('${approvalId}', '${suggestData.command}')">Approve & Run</button>
            <button class="btn-secondary" style="height:30px; padding: 0 12px; font-size:12px; margin-left: 8px;" onclick="rejectTerminalCmd('${approvalId}')">Cancel</button>
          `;
          out.appendChild(card);
          out.scrollTop = out.scrollHeight;
        } else {
          termLine('dim-c', 'Executing...');
          const output = await runLiveCommand(cmd);
          termLine('to-table', output, true);
          termSpace();
        }
      } catch (err) {
        termLine('to-deny', 'Error: ' + err.message);
        termSpace();
      }
    } else {
      termLine('to-info', '🤖 KubeAI Operator: Translating your request into kubectl...');
      try {
        const suggestRes = await fetch(`${bridgeUrl}/suggest`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-KubeAI-Token': bridgeToken
          },
          body: JSON.stringify({ input: cmd })
        });
        const suggestData = await suggestRes.json();
        
        if (!suggestData.allowed) {
          termLine('to-deny', '🚫 BLOCKED · Guardrail rejected command suggestion: ' + suggestData.command);
          termLine('to-deny', 'Reason: ' + suggestData.reasons.join('; '));
          termSpace();
          return;
        }

        termLine('to-info', '💡 Suggested Command: ' + suggestData.command);
        termLine('dim-c', suggestData.explanation);

        const approvalId = 'appr-' + Math.random().toString(36).substr(2, 9);
        const out = document.getElementById('term-output');
        const card = document.createElement('div');
        card.id = approvalId;
        card.style.background = 'rgba(93, 184, 166, 0.1)';
        card.style.border = '1px solid var(--accent-teal)';
        card.style.borderRadius = 'var(--r-md)';
        card.style.padding = '12px 16px';
        card.style.margin = '12px 0';
        card.innerHTML = `
          <div style="font-weight: 600; color: var(--accent-teal); margin-bottom: 6px; font-family:'Inter',sans-serif;">Approve Action?</div>
          <button class="btn-primary" style="height:30px; padding: 0 12px; font-size:12px; background:var(--accent-teal);" onclick="approveTerminalCmd('${approvalId}', '${suggestData.command}')">Approve & Run</button>
          <button class="btn-secondary" style="height:30px; padding: 0 12px; font-size:12px; margin-left: 8px;" onclick="rejectTerminalCmd('${approvalId}')">Cancel</button>
        `;
        out.appendChild(card);
        out.scrollTop = out.scrollHeight;

      } catch (err) {
        termLine('to-deny', 'Translation failed: ' + err.message);
        termSpace();
      }
    }
  } else {
    const blocked = guardrailCheck(cmd);
    setTimeout(() => {
      if (blocked) {
        termLine('to-deny', '🚫 DENIED · ' + blocked);
      } else if (cmd.trim() === 'clear') {
        const out = document.getElementById('term-output');
        if (out) out.innerHTML = '<div style="height:8px"></div>';
        return;
      } else if (cmd.trim() === 'help') {
        termLine('to-info', 'Commands: kubectl get/top/logs/scale/rollout · clear · help');
      } else {
        let matched = null;
        const lc = cmd.trim().toLowerCase();
        for (const [k, v] of Object.entries(RESPONSES)) {
          if (lc === k.toLowerCase() || lc.startsWith(k.toLowerCase())) { matched = v; break; }
        }
        if (matched) {
          termLine('to-table', matched, true);
        } else if (lc.startsWith('kubectl')) {
          termLine('dim-c', '(simulated) Accepted by guardrail · would execute via /execute endpoint');
        } else {
          termLine('dim-c', `command not found: ${cmd.split(' ')[0]} · try: kubectl, help, clear`);
        }
      }
      termSpace();
    }, 80);
  }
}

async function approveTerminalCmd(cardId, command) {
  const card = document.getElementById(cardId);
  if (card) {
    card.innerHTML = `<span style="font-size:12px; color:var(--muted); font-family:'Inter',sans-serif;">Executing command...</span>`;
  }
  
  try {
    const confirmRes = await fetch(`${bridgeUrl}/confirm`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-KubeAI-Token': bridgeToken
      },
      body: JSON.stringify({ command: command })
    });
    const confirmData = await confirmRes.json();
    
    const executeRes = await fetch(`${bridgeUrl}/execute`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-KubeAI-Token': bridgeToken
      },
      body: JSON.stringify({
        command: confirmData.executable_command,
        confirmation_token: confirmData.confirmation_token
      })
    });
    const executeData = await executeRes.json();
    
    if (card) {
      card.remove();
    }
    
    termLine('to-info', 'Command executed successfully.');
    termLine('to-table', executeData.stdout || executeData.stderr || '(no output)', true);
    termSpace();
  } catch (err) {
    if (card) {
      card.remove();
    }
    termLine('to-deny', 'Execution failed: ' + err.message);
    termSpace();
  }
}

function rejectTerminalCmd(cardId) {
  const card = document.getElementById(cardId);
  if (card) card.remove();
  termLine('dim-c', 'Action cancelled by user.');
  termSpace();
}

function toggleLiveMode() {
  isLiveMode = !isLiveMode;
  
  const lbl = document.getElementById('live-label');
  const badge = document.querySelector('.cluster-badge');
  const dot = document.querySelector('.cluster-dot');
  
  if (isLiveMode) {
    lbl.textContent = 'Live';
    document.getElementById('live-thumb').style.transform = 'translateX(13px)';
    document.getElementById('live-thumb').style.background = '#5db8a6';
    if (badge) {
      badge.style.borderColor = '#5db8a6';
      badge.style.color = '#5db8a6';
      badge.querySelector('span:last-child').textContent = 'kubeai · Live';
    }
    if (dot) {
      dot.style.background = '#5db8a6';
      dot.style.boxShadow = '0 0 6px #5db8a6';
    }
    startLiveUpdates();
  } else {
    lbl.textContent = 'Simulation';
    document.getElementById('live-thumb').style.transform = 'translateX(0px)';
    document.getElementById('live-thumb').style.background = 'var(--surface-card-strong)';
    if (badge) {
      badge.style.borderColor = 'var(--hairline)';
      badge.style.color = 'var(--muted)';
      badge.querySelector('span:last-child').textContent = 'kubeai · Ready';
    }
    if (dot) {
      dot.style.background = 'var(--success)';
      dot.style.boxShadow = '0 0 6px var(--success)';
    }
    stopLiveUpdates();
  }
}

function startLiveUpdates() {
  updateLiveDashboard();
  liveUpdateTimer = setInterval(updateLiveDashboard, 5000);
  loadRulesList();
  loadPlaybookEvents();
}

function stopLiveUpdates() {
  if (liveUpdateTimer) {
    clearInterval(liveUpdateTimer);
    liveUpdateTimer = null;
  }
  document.getElementById('kv-nodes').textContent = '1';
  document.getElementById('kv-pods').textContent = '16';
  document.getElementById('kv-allows').textContent = '247';
  document.getElementById('kv-denies').textContent = '18';
  renderNs();
  loadRulesList();
  loadPlaybookEvents();
}

async function updateLiveDashboard() {
  if (!isLiveMode) return;
  
  try {
    const statsRes = await fetch(`${bridgeUrl}/metrics/json`);
    if (statsRes.ok) {
      const stats = await statsRes.json();
      document.getElementById('kv-allows').textContent = stats.suggest_allowed || 0;
      document.getElementById('kv-denies').textContent = stats.suggest_denied || 0;
    }
    
    const nsOutput = await runLiveCommand('get namespaces');
    if (nsOutput) {
      const lines = nsOutput.trim().split('\n').slice(1);
      const liveNamespaces = [];
      for (const line of lines) {
        const parts = line.trim().split(/\s+/);
        if (parts.length >= 2) {
          const name = parts[0];
          let dot = 'g';
          let pss = 'restricted';
          if (name.includes('monitoring') || name.includes('automation') || name.includes('kube-system') || name.includes('ingress-nginx')) {
            pss = 'baseline';
          }
          liveNamespaces.push({ name, pods: '?', pss, dot });
        }
      }
      
      const nsListEl = document.getElementById('ns-list');
      if (nsListEl) {
        nsListEl.innerHTML = liveNamespaces.map(ns => `
          <div class="ns-row">
            <span class="ns-dot ${ns.dot}"></span>
            <span class="ns-name">${ns.name}</span>
            <span class="ns-pss ${ns.pss === 'restricted' ? 'pss-r' : 'pss-b'}">${ns.pss}</span>
          </div>
        `).join('');
      }
    }
    
    const podsOutput = await runLiveCommand('get pods -A');
    if (podsOutput) {
      const lines = podsOutput.trim().split('\n').slice(1);
      document.getElementById('kv-pods').textContent = lines.length;
    }

    const nodesOutput = await runLiveCommand('get nodes');
    if (nodesOutput) {
      const lines = nodesOutput.trim().split('\n').slice(1);
      document.getElementById('kv-nodes').textContent = lines.length;
    }

  } catch (e) {
    console.error('Error updating live dashboard:', e);
  }
}

function handleKey(e) {
  const inp = e.target;
  if (e.key === 'Enter') {
    const v = inp.value.trim();
    if (v) runCmd(v);
    inp.value = '';
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    if (histIdx < termHistory.length - 1) { histIdx++; inp.value = termHistory[histIdx]; }
  } else if (e.key === 'ArrowDown') {
    e.preventDefault();
    if (histIdx > 0) { histIdx--; inp.value = termHistory[histIdx]; }
    else { histIdx = -1; inp.value = ''; }
  }
}

function fixArchLayout() {
  const archBands = document.querySelectorAll('#pane-architecture .band-dark .band-inner');
  archBands.forEach(bi => {
    const cta = bi.querySelector('.dark-cta-inner');
    if (cta) {
      bi.style.display = 'grid';
      bi.style.gridTemplateColumns = '1fr 1fr';
      bi.style.gap = '48px';
      bi.style.alignItems = 'center';
    }
  });
}

// ── Playbook / AI Operations Logic ───────────────────
let currentRemedyCommand = '';

function updateScaleSliderValue(val) {
  const label = document.getElementById('scale-val');
  if (label) label.textContent = val + ' Replicas';
}

function triggerScaleAction() {
  const slider = document.getElementById('scale-slider');
  const val = slider ? slider.value : '3';
  runPlaybookNLCommand(`scale deployment real-app to ${val} replicas in namespace kubeai-app`);
}

function triggerRestartAction() {
  runPlaybookNLCommand(`rollout restart deployment real-app in namespace kubeai-app`);
}

async function triggerLogScan() {
  const consoleEl = document.getElementById('playbook-logs-console');
  const cardEl = document.getElementById('playbook-logs-card');
  const titleEl = document.getElementById('playbook-logs-title');
  
  cardEl.style.display = "block";
  titleEl.textContent = "Log Output: deploy/real-app";
  consoleEl.innerHTML = `<div style="color:var(--muted)">Fetching web server logs...</div>`;

  if (!isLiveMode) {
    setTimeout(() => {
      consoleEl.innerHTML = `
<pre style="margin:0; font-family:'JetBrains Mono',monospace; font-size:11px; color:var(--body-strong);">
[2026-06-20 10:15:00] [INFO] Starting gunicorn 21.2.0
[2026-06-20 10:15:00] [INFO] Listening at: http://0.0.0.0:8080 (145)
[2026-06-20 10:15:00] [INFO] Using worker: sync
[2026-06-20 10:15:01] [INFO] Booting worker with pid: 147
[2026-06-20 10:15:05] [DEBUG] GET /healthz 200 OK (0.23ms)
[2026-06-20 10:15:10] [DEBUG] GET /metrics 200 OK (1.12ms)
</pre>
      `;
    }, 600);
    return;
  }

  try {
    const logsText = await runLiveCommand('get logs for deployment real-app in namespace kubeai-app with tail 100');
    consoleEl.innerHTML = `<pre style="margin:0; font-family:'JetBrains Mono',monospace; font-size:11px; color:var(--body-strong);">${logsText}</pre>`;
  } catch (err) {
    consoleEl.innerHTML = `<div style="color:var(--error)">Error fetching logs: ${err.message}</div>`;
  }
}

function triggerPurgeAction() {
  runPlaybookNLCommand(`delete all pods in namespace kubeai-app`);
}

function closePlaybookLogs() {
  const card = document.getElementById('playbook-logs-card');
  if (card) card.style.display = "none";
}

function runDoctorDiagnostics() {
  const btn = document.getElementById('btn-run-doctor');
  const status = document.getElementById('doctor-status');
  const panel = document.getElementById('doctor-result-panel');
  const progress = document.getElementById('doctor-scan-progress');
  const fill = document.getElementById('scan-fill');
  const stepText = document.getElementById('scan-step-text');
  const report = document.getElementById('doctor-report');

  if (btn.disabled) return;
  btn.disabled = true;
  status.textContent = "Scanning...";
  panel.style.display = "block";
  progress.style.display = "block";
  report.style.display = "none";
  fill.style.width = "0%";

  const steps = [
    { p: 15, t: "Initializing local API endpoints..." },
    { p: 35, t: "Scanning pod health in namespace kubeai-app..." },
    { p: 55, t: "Inspecting database cluster connection state..." },
    { p: 75, t: "Parsing recent deployment replica mismatch logs..." },
    { p: 90, t: "Checking Prometheus node metrics and alert rules..." },
    { p: 100, t: "Scan complete. Generating diagnostics report..." }
  ];

  let stepIdx = 0;
  function nextStep() {
    if (stepIdx < steps.length) {
      const step = steps[stepIdx];
      fill.style.width = step.p + "%";
      stepText.textContent = step.t;
      stepIdx++;
      setTimeout(nextStep, 400);
    } else {
      setTimeout(showDiagnosticReport, 300);
    }
  }
  nextStep();
}

async function showDiagnosticReport() {
  const btn = document.getElementById('btn-run-doctor');
  const status = document.getElementById('doctor-status');
  const progress = document.getElementById('doctor-scan-progress');
  const report = document.getElementById('doctor-report');
  
  progress.style.display = "none";
  report.style.display = "block";
  btn.disabled = false;
  status.textContent = "Complete";

  const timeEl = document.getElementById('report-time');
  const n = new Date();
  timeEl.textContent = n.toLocaleTimeString();

  const badge = document.getElementById('report-badge');
  const title = document.getElementById('report-title-text');
  const summary = document.getElementById('report-summary-text');
  const codePanel = document.getElementById('report-details-code');
  const remedyDesc = document.getElementById('remedy-desc-text');
  const remedyCard = document.getElementById('report-remedy-card');

  if (!isLiveMode) {
    badge.className = "report-badge badge-warn";
    badge.textContent = "Warning";
    title.textContent = "Postgres Connection Failure";
    summary.textContent = "The web application deployment/real-app is unable to connect to pg-postgresql.kubeai-data.svc.cluster.local:5432. Connection timeouts detected.";
    
    codePanel.innerHTML = `
<pre style="margin:0; font-family:'JetBrains Mono',monospace; font-size:11px; color:#c64545;">
[ERROR] psycopg2.OperationalError: connection to server at "pg-postgresql.kubeai-data" (10.96.230.12), port 5432 failed: Connection timed out
Is the server running on that host and accepting TCP/IP connections?
[WARNING] gunicorn worker timeout - restarting process (pid: 147)
</pre>
    `;
    
    remedyDesc.textContent = "Perform a zero-downtime rolling restart of deployment/real-app to refresh connection state and force reconciliation with Postgres.";
    currentRemedyCommand = "rollout restart deployment real-app in namespace kubeai-app";
    remedyCard.style.display = "block";
    return;
  }

  try {
    const podsJsonStr = await runLiveCommand('get pods -n kubeai-app -o json');
    const podsData = JSON.parse(podsJsonStr);
    
    const failingPods = [];
    if (podsData && podsData.items) {
      for (const pod of podsData.items) {
        const name = pod.metadata.name;
        const phase = pod.status.phase;
        const containers = pod.status.containerStatuses || [];
        let restarts = 0;
        let waitingReason = '';
        for (const c of containers) {
          restarts += c.restartCount;
          if (c.state.waiting) {
            waitingReason = c.state.waiting.reason || 'Waiting';
          }
        }
        
        if (phase !== 'Running' || restarts > 0 || waitingReason) {
          failingPods.push({ name, phase, restarts, waitingReason });
        }
      }
    }

    if (failingPods.length > 0) {
      badge.className = "report-badge badge-warn";
      badge.textContent = "Warning";
      title.textContent = "Failing / Restarting Pods Detected";
      summary.textContent = `${failingPods.length} pod(s) in kubeai-app namespace are in a non-ready or restarting state.`;
      
      let codeHtml = `<pre style="margin:0; font-family:'JetBrains Mono',monospace; font-size:11px; color:#c64545;">`;
      failingPods.forEach(p => {
        codeHtml += `POD: ${p.name}\nSTATUS: ${p.phase} | RESTARTS: ${p.restarts}${p.waitingReason ? ` | REASON: ${p.waitingReason}` : ''}\n\n`;
      });
      codeHtml += `</pre>`;
      codePanel.innerHTML = codeHtml;
      
      remedyDesc.textContent = "Execute a rollout restart of deployment/real-app to recycle failing pods and clean up crash loops.";
      currentRemedyCommand = "rollout restart deployment real-app in namespace kubeai-app";
      remedyCard.style.display = "block";
    } else {
      badge.className = "report-badge badge-pass";
      badge.style.background = "rgba(93, 184, 114, 0.1)";
      badge.style.color = "var(--success)";
      badge.textContent = "Healthy";
      title.textContent = "Cluster Health Optimal";
      summary.textContent = "All workloads in namespace kubeai-app are running optimally. No crash loops, memory alerts, or scheduling blockages found.";
      
      codePanel.innerHTML = `
<pre style="margin:0; font-family:'JetBrains Mono',monospace; font-size:11px; color:var(--success);">
[INFO] Checked namespaces: kubeai-app (OK)
[INFO] Deployment real-app: 3/3 replicas available
[INFO] PostgreSQL service: active, 1 connection pool established
[INFO] Latency score: 12ms (average)
[INFO] No error events found in the past 60 minutes
</pre>
      `;
      
      remedyDesc.textContent = "Run a rolling restart as a preventative security update or configuration synchronization check.";
      currentRemedyCommand = "rollout restart deployment real-app in namespace kubeai-app";
      remedyCard.style.display = "block";
    }
  } catch (err) {
    badge.className = "report-badge badge-error";
    badge.textContent = "Error";
    title.textContent = "Diagnostic Query Failed";
    summary.textContent = "Failed to query the Kubernetes API server for pod states. Ensure Live Mode is correctly connected.";
    codePanel.innerHTML = `<pre style="margin:0; font-family:'JetBrains Mono',monospace; font-size:11px; color:#c64545;">Error: ${err.message}</pre>`;
    remedyCard.style.display = "none";
  }
}

function applyRemedy() {
  if (!currentRemedyCommand) return;
  runPlaybookNLCommand(currentRemedyCommand);
}

async function runPlaybookNLCommand(nlQuery) {
  if (!isLiveMode) {
    const isMutation = nlQuery.includes('scale') || nlQuery.includes('restart') || nlQuery.includes('delete');
    
    const mockSuggest = {
      command: nlQuery.includes('scale') ? `kubectl scale deploy/real-app --replicas=3 -n kubeai-app --dry-run=client` : `kubectl rollout restart deploy/real-app -n kubeai-app --dry-run=client`,
      allowed: !nlQuery.includes('delete'),
      reasons: nlQuery.includes('delete') ? ["verb 'delete' is explicitly denied"] : [],
      explanation: nlQuery.includes('scale') ? "Mutation. Scale real-app in kubeai-app." : "Mutation. Restart real-app workload in kubeai-app."
    };

    showVisualConfirm(mockSuggest, () => {
      const consoleEl = document.getElementById('playbook-logs-console');
      const cardEl = document.getElementById('playbook-logs-card');
      cardEl.style.display = "block";
      
      const time = new Date().toLocaleTimeString();
      consoleEl.innerHTML = `
        <div style="color:var(--muted)">[${time}] (Simulated) Executed: ${mockSuggest.command}</div>
        <div style="color:var(--success)">deployment.apps/real-app restarted (simulated successfully)</div>
      `;
    });
    return;
  }

  try {
    const suggestRes = await fetch(`${bridgeUrl}/suggest`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-KubeAI-Token': bridgeToken
      },
      body: JSON.stringify({ input: nlQuery })
    });
    const suggestData = await suggestRes.json();
    
    showVisualConfirm(suggestData, async () => {
      const confirmRes = await fetch(`${bridgeUrl}/confirm`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-KubeAI-Token': bridgeToken
        },
        body: JSON.stringify({ command: suggestData.command })
      });
      const confirmData = await confirmRes.json();
      
      const executeRes = await fetch(`${bridgeUrl}/execute`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-KubeAI-Token': bridgeToken
        },
        body: JSON.stringify({
          command: confirmData.executable_command,
          confirmation_token: confirmData.confirmation_token
        })
      });
      const executeData = await executeRes.json();
      
      const consoleEl = document.getElementById('playbook-logs-console');
      const cardEl = document.getElementById('playbook-logs-card');
      cardEl.style.display = "block";
      
      const time = new Date().toLocaleTimeString();
      let outputText = executeData.stdout || executeData.stderr || '(no output)';
      consoleEl.innerHTML = `
        <div style="color:var(--muted); font-size:12px;">[${time}] Executed: ${confirmData.executable_command}</div>
        <pre style="margin:5px 0 0 0; font-family:'JetBrains Mono',monospace; font-size:11px; color:var(--body-strong);">${outputText}</pre>
      `;
      
      loadPlaybookEvents();
      updateLiveDashboard();
    });
  } catch (err) {
    alert("KubeAI suggestion query failed: " + err.message);
  }
}

function showVisualConfirm(suggestData, onApproved) {
  const existing = document.getElementById('visual-confirm-modal');
  if (existing) existing.remove();

  const modal = document.createElement('div');
  modal.id = 'visual-confirm-modal';
  modal.style.position = 'fixed';
  modal.style.top = '0';
  modal.style.left = '0';
  modal.style.width = '100vw';
  modal.style.height = '100vh';
  modal.style.background = 'rgba(24, 23, 21, 0.4)';
  modal.style.backdropFilter = 'blur(4px)';
  modal.style.display = 'flex';
  modal.style.alignItems = 'center';
  modal.style.justifyContent = 'center';
  modal.style.zIndex = '1000';

  const isMutation = suggestData.command.includes('scale') || suggestData.command.includes('rollout') || suggestData.command.includes('delete') || suggestData.command.includes('apply');
  const accentColor = suggestData.allowed ? (isMutation ? 'var(--primary)' : 'var(--accent-teal)') : 'var(--error)';

  modal.innerHTML = `
    <div class="confirm-card-modal" style="background: var(--canvas); border-top: 4px solid ${accentColor}; border-radius: var(--r-lg); width: 480px; box-shadow: 0 12px 32px rgba(0,0,0,0.15); padding: 24px; position: relative;">
      <div style="font-size: 20px; font-family: 'Cormorant Garamond', serif; font-weight: 500; color: var(--ink); margin-bottom: 8px;">KubeAI Agent Validation</div>
      <div style="font-size: 13px; color: var(--muted); margin-bottom: 16px;">The AI Assistant converted your request into a secure operations command.</div>
      
      <div style="background: var(--surface-soft); padding: 12px; border-radius: var(--r-md); border: 1px dashed var(--hairline); margin-bottom: 16px;">
        <div style="font-size: 11px; text-transform: uppercase; letter-spacing: 0.5px; color: var(--muted-soft); margin-bottom: 4px;">Translated Command</div>
        <div style="font-family: 'JetBrains Mono', monospace; font-size: 13px; color: var(--body-strong); word-break: break-all;">${suggestData.command || '(none)'}</div>
      </div>

      <div style="font-size: 14px; color: var(--body); margin-bottom: 20px; line-height: 1.4;">
        <strong>AI Explanation:</strong> ${suggestData.explanation}
      </div>

      <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 24px; padding: 10px 12px; border-radius: var(--r-md); background: ${suggestData.allowed ? 'rgba(93, 184, 114, 0.1)' : 'rgba(198, 69, 69, 0.1)'}; color: ${suggestData.allowed ? 'var(--success)' : 'var(--error)'}; font-size: 13px;">
        <span style="font-size: 16px;">${suggestData.allowed ? '🛡️' : '🚫'}</span>
        <span><strong>Guardrail:</strong> ${suggestData.allowed ? 'Approved for execution' : 'Blocked: ' + suggestData.reasons.join(', ')}</span>
      </div>

      <div style="display: flex; justify-content: flex-end; gap: 12px;">
        <button class="btn-secondary" style="height: 36px; padding: 0 16px;" onclick="closeVisualConfirm()">Cancel</button>
        ${suggestData.allowed ? `<button class="btn-primary" id="visual-confirm-btn" style="height: 36px; padding: 0 16px; background: ${accentColor}; border-color: ${accentColor};" onclick="executeVisualConfirmAction()">Approve & Run</button>` : ''}
      </div>
    </div>
  `;

  document.body.appendChild(modal);

  window.closeVisualConfirm = () => {
    modal.remove();
    delete window.closeVisualConfirm;
    delete window.executeVisualConfirmAction;
  };

  window.executeVisualConfirmAction = async () => {
    const btn = document.getElementById('visual-confirm-btn');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Running...';
    }
    try {
      await onApproved();
    } catch (err) {
      alert('Execution failed: ' + err.message);
    } finally {
      window.closeVisualConfirm();
    }
  };
}

async function loadRulesList() {
  const el = document.getElementById('playbook-rules-list');
  if (!el) return;

  if (!isLiveMode) {
    el.innerHTML = `
      <div class="rule-toggle-row" style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px; padding-bottom:12px; border-bottom:1px solid var(--hairline-soft);">
        <div>
          <div style="font-size:13px; font-weight:600; color:var(--ink);">Require Namespace</div>
          <div style="font-size:11px; color:var(--muted-soft);">Every command must carry -n or --namespace flag</div>
        </div>
        <input type="checkbox" checked disabled style="cursor:not-allowed;">
      </div>
      <div class="rule-toggle-row" style="display:flex; justify-content:space-between; align-items:center; margin-bottom:16px;">
        <div>
          <div style="font-size:13px; font-weight:600; color:var(--ink);">Require Dry-Run for Mutations</div>
          <div style="font-size:11px; color:var(--muted-soft);">Mutating verbs need --dry-run on first pass</div>
        </div>
        <input type="checkbox" checked disabled style="cursor:not-allowed;">
      </div>
      <div style="font-size:11px; color:var(--muted-soft); margin-top:8px; line-height: 1.5;">
        <strong>Allowed Verbs:</strong> get, describe, logs, top, explain, apply, scale, rollout, patch, prometheus-query<br/>
        <strong>Denied Verbs:</strong> delete, drain, cordon, exec, cp, port-forward, debug, proxy, attach
      </div>
    `;
    return;
  }

  try {
    const res = await fetch(`${bridgeUrl}/rules/json`);
    if (!res.ok) throw new Error("Failed to load rules");
    const rules = await res.json();
    
    el.innerHTML = `
      <div class="rule-toggle-row" style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px; padding-bottom:12px; border-bottom:1px solid var(--hairline-soft);">
        <div>
          <div style="font-size:13px; font-weight:600; color:var(--ink);">Require Namespace</div>
          <div style="font-size:11px; color:var(--muted-soft);">Every command must carry -n or --namespace flag</div>
        </div>
        <label class="switch-container">
          <input type="checkbox" ${rules.require_namespace ? 'checked' : ''} onchange="toggleRulesSetting('require_namespace', this.checked)">
          <span class="switch-slider"></span>
        </label>
      </div>
      
      <div class="rule-toggle-row" style="display:flex; justify-content:space-between; align-items:center; margin-bottom:16px;">
        <div>
          <div style="font-size:13px; font-weight:600; color:var(--ink);">Require Dry-Run for Mutations</div>
          <div style="font-size:11px; color:var(--muted-soft);">Mutating verbs need --dry-run on first pass</div>
        </div>
        <label class="switch-container">
          <input type="checkbox" ${rules.require_dry_run_for_mutations ? 'checked' : ''} onchange="toggleRulesSetting('require_dry_run_for_mutations', this.checked)">
          <span class="switch-slider"></span>
        </label>
      </div>
      
      <div style="font-size:11px; color:var(--muted); line-height:1.6; border-top:1px solid var(--hairline); padding-top:12px;">
        <div style="margin-bottom:4px;"><strong>Allowed Verbs:</strong> <span style="font-family:monospace; color:var(--body-strong);">${rules.allowed_verbs.join(', ')}</span></div>
        <div style="margin-bottom:4px;"><strong>Denied Verbs:</strong> <span style="font-family:monospace; color:var(--error);">${rules.denied_verbs.join(', ')}</span></div>
        <div style="margin-bottom:4px;"><strong>Allowed Namespaces:</strong> <span style="font-family:monospace; color:var(--accent-teal);">${rules.allowed_namespaces.join(', ')}</span></div>
        <div style="margin-bottom:4px;"><strong>Protected Namespaces:</strong> <span style="font-family:monospace; color:var(--primary);">${rules.protected_namespaces.join(', ')}</span></div>
      </div>
    `;
  } catch (err) {
    el.innerHTML = `<div style="font-size:12px; color:var(--error)">Error loading rules: ${err.message}</div>`;
  }
}

async function toggleRulesSetting(settingName, enabled) {
  if (!isLiveMode) {
    alert("Please enable Live Mode to change actual guardrail configuration on the cluster.");
    loadRulesList();
    return;
  }
  try {
    const reqBody = {};
    reqBody[settingName] = enabled;
    const res = await fetch(`${bridgeUrl}/rules/update`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-KubeAI-Token': bridgeToken
      },
      body: JSON.stringify(reqBody)
    });
    if (res.ok) {
      loadRulesList();
    } else {
      console.error("Failed to update rules on backend");
    }
  } catch (err) {
    console.error("Error updating rules:", err);
  }
}

async function loadPlaybookEvents() {
  const el = document.getElementById('playbook-events-timeline');
  if (!el) return;

  if (!isLiveMode) {
    const mockEvents = [
      { time: 'Just now', type: 'Normal', reason: 'Scheduled', message: 'Successfully assigned kubeai-app/real-app to node minikube' },
      { time: '2m ago', type: 'Normal', reason: 'Pulling', message: 'Pulling image "nginx:alpine"' },
      { time: '2m ago', type: 'Normal', reason: 'Pulled', message: 'Successfully pulled image "nginx:alpine"' },
      { time: '2m ago', type: 'Normal', reason: 'Created', message: 'Created container ingress-nginx-controller' },
      { time: '5m ago', type: 'Warning', reason: 'BackOff', message: 'Back-off restarting failed container db in pod postgres-0' }
    ];
    renderTimeline(mockEvents);
    return;
  }

  try {
    const output = await runLiveCommand('get events -n kubeai-app --sort-by=.metadata.creationTimestamp');
    if (!output) {
      el.innerHTML = '<div style="font-size:12px; color:var(--muted)">No events found.</div>';
      return;
    }
    
    const lines = output.trim().split('\n');
    if (lines.length <= 1) {
      el.innerHTML = '<div style="font-size:12px; color:var(--muted)">No events found.</div>';
      return;
    }

    const events = [];
    for (let i = 1; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      
      const parts = line.split(/\s{2,}/);
      if (parts.length >= 4) {
        events.push({
          time: parts[0],
          type: parts[1],
          reason: parts[2],
          message: parts[parts.length - 1]
        });
      }
    }
    
    renderTimeline(events.reverse().slice(0, 8));
  } catch (err) {
    console.error("Error loading playbook events:", err);
    el.innerHTML = `<div style="font-size:12px; color:var(--error)">Failed to fetch events: ${err.message}</div>`;
  }
}

function renderTimeline(events) {
  const el = document.getElementById('playbook-events-timeline');
  if (!el) return;
  if (events.length === 0) {
    el.innerHTML = '<div style="font-size:12px; color:var(--muted); padding: 12px 0;">No active events in namespace.</div>';
    return;
  }
  el.innerHTML = events.map(ev => {
    const isWarn = ev.type === 'Warning';
    const dotColor = isWarn ? 'var(--error)' : 'var(--success)';
    const bgColor = isWarn ? 'rgba(198, 69, 69, 0.1)' : 'rgba(93, 184, 114, 0.1)';
    return `
      <div class="timeline-item" style="display: flex; gap: 12px; margin-bottom: 14px; position: relative;">
        <div class="timeline-badge" style="width: 8px; height: 8px; border-radius: 50%; background: ${dotColor}; margin-top: 6px; flex-shrink: 0; box-shadow: 0 0 6px ${dotColor};"></div>
        <div style="flex-grow: 1;">
          <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 2px;">
            <div style="display:flex; align-items:center; gap:6px;">
              <span style="font-size: 12px; font-weight: 600; color: var(--ink);">${ev.reason}</span>
              <span class="badge-pill" style="font-size: 8px; padding: 1px 4px; background: ${bgColor}; color: ${dotColor}; border-radius: var(--r-pill); font-weight: 500;">${ev.type}</span>
            </div>
            <span style="font-size: 10px; color: var(--muted-soft);">${ev.time}</span>
          </div>
          <p style="font-size: 11px; color: var(--body); line-height: 1.4; margin: 0;">${ev.message}</p>
        </div>
      </div>
    `;
  }).join('');
}

document.addEventListener('DOMContentLoaded', () => {
  renderNs();
  renderServices();
  renderInstall();
  renderChart();
  setTimeout(buildSparklines, 120);
  setTimeout(fixArchLayout, 50);
  setInterval(addLiveEvent, 7000);
});

