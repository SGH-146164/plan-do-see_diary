import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const { SUPABASE_URL, SUPABASE_ANON_KEY } = window.APP_CONFIG || {};
const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// 클라이언트 세션 ID & 기기 라벨 생성
const CLIENT_SESSION_KEY = "pds_client_session_id";

function getClientSessionId() {
  let id = sessionStorage.getItem(CLIENT_SESSION_KEY);
  if (!id) {
    id = crypto.randomUUID();
    sessionStorage.setItem(CLIENT_SESSION_KEY, id);
  }
  return id;
}

function getDeviceLabel() {
  const ua = navigator.userAgent;
  const os = /Windows/i.test(ua) ? "Windows"
    : /Mac/i.test(ua) ? "macOS"
    : /Android/i.test(ua) ? "Android"
    : /iPhone|iPad/i.test(ua) ? "iOS"
    : "기타 OS";
  const browser = /Edg/i.test(ua) ? "Edge"
    : /Chrome/i.test(ua) ? "Chrome"
    : /Firefox/i.test(ua) ? "Firefox"
    : /Safari/i.test(ua) ? "Safari"
    : "기타 브라우저";
  return `${os} · ${browser}`;
}

// 세션 동기화, 상태 초기화, 로그아웃 범위 처리
let currentSession = null;

function clearPrivateState() {
  state.plans = [];
  state.logs = [];
  state.reviews = [];
  state.drilldown = null;
  state.activeMetricId = null;
  renderSummary();
  renderPlans();
}

function syncAuthUI(session) {
  currentSession = session;
  const isAuthed = Boolean(session?.user);
  const banner = document.querySelector(".notice-banner");
  const authGate = document.getElementById("auth-gate");
  const mainEl = document.querySelector("main.container");
  const emailEl = document.getElementById("auth-user-email");
  const btnSession = document.getElementById("btn-open-session-modal");
  const btnLogout = document.getElementById("btn-quick-logout");

  banner?.classList.toggle("hidden", isAuthed);
  authGate?.classList.toggle("hidden", isAuthed);
  mainEl?.classList.toggle("hidden", !isAuthed);
  emailEl?.classList.toggle("hidden", !isAuthed);
  btnSession?.classList.toggle("hidden", !isAuthed);
  btnLogout?.classList.toggle("hidden", !isAuthed);

  if (emailEl) {
    emailEl.textContent = isAuthed ? session.user.email : "";
  }
}

async function upsertCurrentSessionRow(session) {
  if (!session?.user) return;
  const expiresAt = session.expires_at
    ? new Date(session.expires_at * 1000).toISOString()
    : null;

  await supabase.from("user_sessions").upsert({
    user_id: session.user.id,
    client_session_id: getClientSessionId(),
    device_label: getDeviceLabel(),
    last_seen_at: new Date().toISOString(),
    expires_at: expiresAt,
    revoked_at: null
  }, { onConflict: "user_id,client_session_id" });
}

async function openSessionModal() {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return;

  const box = document.getElementById("current-session-box");
  const expText = session.expires_at
    ? new Date(session.expires_at * 1000).toLocaleString("ko-KR")
    : "확인 불가";

  box.replaceChildren(
    el("div", { textContent: `계정: ${session.user.email}` }),
    el("div", { textContent: `기기: ${getDeviceLabel()} (현재 기기)` }),
    el("div", { textContent: `세션 만료 예정: ${expText}` })
  );

  const { data: rows } = await supabase
    .from("user_sessions")
    .select("*")
    .order("last_seen_at", { ascending: false });

  const mySid = getClientSessionId();
  const listEl = document.getElementById("session-history-list");
  listEl.replaceChildren(
    ...(rows || []).map((r) => {
      const isCurrent = r.client_session_id === mySid && !r.revoked_at;
      const statusText = r.revoked_at ? "종료됨" : isCurrent ? "현재 활성" : "활성";
      return el("li", { textContent: `${r.device_label} | 최근 활동: ${r.last_seen_at.slice(0, 16)} | 상태: ${statusText}` });
    })
  );

  document.getElementById("session-dialog").showModal();
}

async function signOutWithScope(scope) {
  const userId = currentSession?.user?.id;
  const mySid = getClientSessionId();
  const nowIso = new Date().toISOString();

  if (userId) {
    if (scope === "local") {
      await supabase.from("user_sessions")
        .update({ revoked_at: nowIso })
        .eq("user_id", userId)
        .eq("client_session_id", mySid);
    } else if (scope === "others") {
      await supabase.from("user_sessions")
        .update({ revoked_at: nowIso })
        .eq("user_id", userId)
        .neq("client_session_id", mySid);
    } else if (scope === "global") {
      await supabase.from("user_sessions")
        .update({ revoked_at: nowIso })
        .eq("user_id", userId);
    }
  }

  await supabase.auth.signOut({ scope });
  document.getElementById("session-dialog").close();
}

// 인증 이벤트 구독
supabase.auth.onAuthStateChange(async (event, session) => {
  syncAuthUI(session);
  if (session?.user) {
    await upsertCurrentSessionRow(session);
    await loadAllData();
  } else {
    clearPrivateState();
  }
});

// 버튼 이벤트 연결
document.getElementById("auth-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = document.getElementById("auth-email").value.trim();
  const password = document.getElementById("auth-password").value;
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  document.getElementById("auth-message").textContent = error ? `로그인 실패: ${error.message}` : "";
});

document.getElementById("btn-signup").addEventListener("click", async () => {
  const email = document.getElementById("auth-email").value.trim();
  const password = document.getElementById("auth-password").value;
  const { error } = await supabase.auth.signUp({ email, password });
  document.getElementById("auth-message").textContent = error
    ? `회원가입 실패: ${error.message}`
    : "가입 확인 메일을 확인해 주세요(이메일 인증 설정 시).";
});

document.getElementById("btn-open-session-modal").addEventListener("click", openSessionModal);
document.getElementById("btn-close-session-dialog").addEventListener("click", () => {
  document.getElementById("session-dialog").close();
});
document.getElementById("btn-quick-logout").addEventListener("click", () => signOutWithScope("local"));
document.getElementById("btn-logout-local").addEventListener("click", () => signOutWithScope("local"));
document.getElementById("btn-logout-others").addEventListener("click", () => signOutWithScope("others"));
document.getElementById("btn-logout-global").addEventListener("click", () => signOutWithScope("global"));

// 1. 초기 화면 잠금 (JS 에러가 나도 메인 폼 노출 방지)
syncAuthUI(null);

// 2. 세션 확인
supabase.auth.getSession().then(({ data, error }) => {
  if (error) console.error("세션 조회 오류:", error);
  syncAuthUI(data?.session ?? null);
  if (data?.session?.user) {
    void loadAllData();
  }
});

// 3. 인증 상태 변경 구독
supabase.auth.onAuthStateChange((_event, session) => {
  syncAuthUI(session);
  if (session?.user) {
    void (async () => {
      try {
        await upsertCurrentSessionRow(session);
        await loadAllData();
      } catch (err) {
        console.error("데이터 로드 실패:", err);
      }
    })();
  } else {
    clearPrivateState();
  }
});

// 요청 세션별 멱등성 키 캐시 (중복 제출 방지)
const pendingIdempotencyKeys = new Map();
function getIdempotencyKey(actionKey) {
  if (!pendingIdempotencyKeys.has(actionKey)) {
    pendingIdempotencyKeys.set(actionKey, crypto.randomUUID());
  }
  return pendingIdempotencyKeys.get(actionKey);
}
function clearIdempotencyKey(actionKey) {
  pendingIdempotencyKeys.delete(actionKey);
}

let state = {
  plans: [],
  logs: [],
  reviews: [],
  search: "",
  category: "",
  status: "",
  drilldown: null, // 'all' | 'completed' | 'delayed' | 'blocked' | null
  activeMetricId: null,
  sort: "created_at.desc",
  periodStart: "",
  periodEnd: ""
};

const SORT_LABELS = {
  "created_at.desc": "정렬 기준: 최신 생성순",
  "priority.asc": "정렬 기준: 우선순위순",
  "end_date.asc": "정렬 기준: 마감일 빠른순",
  "estimated_minutes.desc": "정렬 기준: 예상 시간 긴순"
};

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "className") node.className = v;
    else if (k === "textContent") node.textContent = v;
    else if (k.startsWith("on") && typeof v === "function") {
      node.addEventListener(k.slice(2).toLowerCase(), v);
    } else {
      node.setAttribute(k, v);
    }
  }
  for (const child of children) {
    if (typeof child === "string") node.appendChild(document.createTextNode(child));
    else if (child) node.appendChild(child);
  }
  return node;
}

async function loadAllData() {
  const [plansRes, logsRes, reviewsRes] = await Promise.all([
    supabase.from("plans").select("*").order("created_at", { ascending: false }),
    supabase.from("execution_logs").select("*").order("started_at", { ascending: false }),
    supabase.from("reviews").select("*").order("created_at", { ascending: false })
  ]);

  if (plansRes.error) console.error(plansRes.error);
  state.plans = plansRes.data || [];
  state.logs = logsRes.data || [];
  state.reviews = reviewsRes.data || [];

  renderImprovementHint();
  renderSummary();
  renderPlans();
}

function renderImprovementHint() {
  const hintBox = document.getElementById("improvement-hint");
  const latestReview = state.reviews[0];
  if (!latestReview || !latestReview.next_plan_improvement) {
    hintBox.classList.add("hidden");
    return;
  }
  hintBox.classList.remove("hidden");
  hintBox.replaceChildren(
    el("strong", { textContent: "이전 회고 개선점: " }),
    el("span", { textContent: latestReview.next_plan_improvement })
  );
}

function isInPeriod(plan) {
  if (!state.periodStart && !state.periodEnd) return true;
  if (state.periodStart && plan.end_date < state.periodStart) return false;
  if (state.periodEnd && plan.start_date > state.periodEnd) return false;
  return true;
}

function renderSummary() {
  const today = new Date().toISOString().slice(0, 10);
  const targetPlans = state.plans.filter(isInPeriod);
  const targetPlanIds = new Set(targetPlans.map((p) => p.id));
  const targetLogs = state.logs.filter((l) => targetPlanIds.has(l.plan_id));

  const completedCount = targetPlans.filter((p) => p.status === "완료").length;
  const delayedCount = targetPlans.filter((p) => p.status !== "완료" && p.end_date < today).length;
  const blockedPlanIds = new Set(
    targetLogs.filter((l) => l.blocker_reason && l.blocker_reason.trim()).map((l) => l.plan_id)
  );
  targetPlans.filter((p) => p.status === "막힘").forEach((p) => blockedPlanIds.add(p.id));

  const estSum = targetPlans.reduce((acc, p) => acc + (p.estimated_minutes || 0), 0);
  const actSum = targetLogs.reduce((acc, l) => acc + (l.actual_minutes || 0), 0);

  const metrics = [
    { id: "total", key: "all", label: "계획 수", value: `${targetPlans.length}건` },
    { id: "completed", key: "completed", label: "완료 수", value: `${completedCount}건` },
    { id: "delayed", key: "delayed", label: "지연 수", value: `${delayedCount}건` },
    { id: "blocked", key: "blocked", label: "막힘 수", value: `${blockedPlanIds.size}건` },
    { id: "time", key: "all", label: "예상 / 실제 시간", value: `${formatMinutesToHM(estSum)} / ${formatMinutesToHM(actSum)}` }
  ];

  const container = document.getElementById("summary-cards");
  const activeMetric = metrics.find((m) => m.id === state.activeMetricId);

  const cardNodes = metrics.map((m) => {
    const isSelected = state.activeMetricId === m.id;
    return el("button", {
      type: "button",
      className: isSelected ? "kpi-card is-active" : "kpi-card",
      "aria-pressed": isSelected ? "true" : "false",
      onClick: () => {
        if (state.activeMetricId === m.id) {
          state.activeMetricId = null;
          state.drilldown = null;
        } else {
          state.activeMetricId = m.id;
          state.drilldown = m.key;
        }
        renderSummary();
        renderPlans();
        if (state.drilldown) {
          document.getElementById("plan-list").scrollIntoView({ behavior: "smooth" });
        }
      }
    }, [
      el("div", { className: "kpi-label", textContent: m.label }),
      el("div", { className: "kpi-value", textContent: m.value })
    ]);
  });

  const statusBar = activeMetric
    ? [
        el("div", { className: "drilldown-bar" }, [
          el("span", { textContent: `선택된 집계 필터: ${activeMetric.label} (${activeMetric.value})` }),
          el("button", {
            type: "button",
            className: "btn-secondary",
            textContent: "집계 선택 해제",
            onClick: () => {
              state.activeMetricId = null;
              state.drilldown = null;
              renderSummary();
              renderPlans();
            }
          })
        ])
      ]
    : [];

  container.replaceChildren(...cardNodes, ...statusBar);
}

function formatMinutesToHM(totalMinutes) {
  const safe = Math.max(0, Math.floor(Number(totalMinutes) || 0));
  const hours = Math.floor(safe / 60);
  const minutes = safe % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

function getFilteredAndSortedPlans() {
  const today = new Date().toISOString().slice(0, 10);
  const q = state.search.trim().toLowerCase();
  const priorityRank = { "높음": 1, "중간": 2, "낮음": 3 };

  const blockedIds = new Set(
    state.logs.filter((l) => l.blocker_reason && l.blocker_reason.trim()).map((l) => l.plan_id)
  );

  let list = state.plans.filter((p) => {
    if (!isInPeriod(p)) return false;
    if (state.category && p.category !== state.category) return false;
    if (state.status && p.status !== state.status) return false;

    if (state.drilldown === "completed" && p.status !== "완료") return false;
    if (state.drilldown === "delayed" && !(p.status !== "완료" && p.end_date < today)) return false;
    if (state.drilldown === "blocked" && !(p.status === "막힘" || blockedIds.has(p.id))) return false;

    if (q) {
      const planLogsText = state.logs
        .filter((l) => l.plan_id === p.id)
        .map((l) => l.blocker_reason || "")
        .join(" ");
      const planReviewText = state.reviews
        .filter((r) => r.plan_id === p.id)
        .map((r) => `${r.reflection_note || ""} ${r.next_plan_improvement || ""}`)
        .join(" ");
      const hay = `${p.category} ${p.success_criteria} ${planLogsText} ${planReviewText}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (state.sort === "priority.asc") {
    list.sort((a, b) => (priorityRank[a.priority] || 9) - (priorityRank[b.priority] || 9));
  } else if (state.sort === "end_date.asc") {
    list.sort((a, b) => a.end_date.localeCompare(b.end_date));
  } else if (state.sort === "estimated_minutes.desc") {
    list.sort((a, b) => (b.estimated_minutes || 0) - (a.estimated_minutes || 0));
  } else {
    list.sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  return list;
}

// 회고 조회 헬퍼 함수
function getReviewByPlanId(planId) {
  return state.reviews.find((r) => r.plan_id === planId) || null;
}

function renderReviewSummaryNode(review) {
  if (!review) {
    return el("div", {
      className: "review-preview empty",
      textContent: "회고 노트: 아직 작성된 회고가 없습니다."
    });
  }

  const noteText = review.reflection_note?.trim()
    ? review.reflection_note.trim()
    : "(메모 없음)";
  const improvementText = review.next_plan_improvement?.trim()
    ? review.next_plan_improvement.trim()
    : "(개선점 없음)";
  const updatedText = (review.updated_at || review.created_at || "").slice(0, 16).replace("T", " ");

  return el("div", { className: "review-preview" }, [
    el("div", { className: "review-meta", textContent: `회고 기록${updatedText ? ` · ${updatedText}` : ""}` }),
    el("div", { textContent: `회고 노트: ${noteText}` }),
    el("div", { textContent: `다음 계획 개선점: ${improvementText}` })
  ]);
}

function renderPlans() {
  document.getElementById("sort-indicator").textContent = SORT_LABELS[state.sort] || "정렬 기준";
  const listEl = document.getElementById("plan-list");
  const items = getFilteredAndSortedPlans();

  if (items.length === 0) {
    listEl.replaceChildren(el("p", { textContent: "조건에 맞는 계획이 없습니다." }));
    return;
  }

  listEl.replaceChildren(
    ...items.map((plan) => {
      const review = getReviewByPlanId(plan.id);

      return el("div", { className: "plan-item" }, [
        el("div", { className: "plan-main" }, [
          el("strong", { textContent: `[${plan.category}] ${plan.success_criteria}` }),
          el("div", {
            textContent: `기간: ${plan.start_date} ~ ${plan.end_date} | 우선순위: ${plan.priority} | 예상: ${formatMinutesToHM(plan.estimated_minutes)} | 상태: ${plan.status}`
          }),
          renderReviewSummaryNode(review)
        ]),
        el("button", {
          type: "button",
          textContent: "실행·회고·이력",
          onClick: () => openDetailDialog(plan)
        })
      ]);
    })
  );
}

async function openDetailDialog(plan) {
  const dialog = document.getElementById("detail-dialog");
  const content = document.getElementById("detail-content");

  const { data: histories } = await supabase
    .from("plan_histories")
    .select("*")
    .eq("plan_id", plan.id)
    .order("changed_at", { ascending: false });

  const planLogs = state.logs.filter((l) => l.plan_id === plan.id);
  const existingReview = state.reviews.find((r) => r.plan_id === plan.id);

  // 수정 폼 (수정 시 DB 트리거가 수정 전 데이터를 plan_histories에 자동 저장)
  const editCriteria = el("input", { type: "text", value: plan.success_criteria });
  const editEst = el("input", { type: "number", min: "0", value: String(plan.estimated_minutes) });
  const editPriority = el("select", {}, [
    el("option", { value: "높음", ...(plan.priority === "높음" ? { selected: "selected" } : {}) }, ["높음"]),
    el("option", { value: "중간", ...(plan.priority === "중간" ? { selected: "selected" } : {}) }, ["중간"]),
    el("option", { value: "낮음", ...(plan.priority === "낮음" ? { selected: "selected" } : {}) }, ["낮음"])
  ]);

  const btnSaveEdit = el("button", {
    type: "button",
    textContent: "계획 수정 저장",
    onClick: async () => {
      const { error } = await supabase
        .from("plans")
        .update({
          success_criteria: editCriteria.value.trim(),
          estimated_minutes: Number(editEst.value),
          priority: editPriority.value
        })
        .eq("id", plan.id);
      if (!error) {
        await loadAllData();
        dialog.close();
      }
    }
  });

  // 실행 기록 폼 (멱등성 키 사용)
  const startInput = el("input", { type: "datetime-local" });
  const endInput = el("input", { type: "datetime-local" });
  const actualInput = el("input", { type: "number", min: "0", value: String(plan.estimated_minutes) });
  const blockerInput = el("input", { type: "text", placeholder: "막힘 사유 (선택)" });
  const completeCheck = el("input", { type: "checkbox" });
  const execActionId = `exec-${plan.id}`;

  const btnAddLog = el("button", {
    type: "button",
    textContent: "실행 기록 저장",
    onClick: async () => {
      if (!startInput.value) return;
      const key = getIdempotencyKey(execActionId);
      const isCompleted = completeCheck.checked;

      const { error: logError } = await supabase
        .from("execution_logs")
        .upsert({
          plan_id: plan.id,
          idempotency_key: key,
          started_at: new Date(startInput.value).toISOString(),
          ended_at: endInput.value ? new Date(endInput.value).toISOString() : null,
          actual_minutes: Number(actualInput.value) || 0,
          blocker_reason: blockerInput.value.trim() || null,
          is_completed: isCompleted
        }, { onConflict: "idempotency_key", ignoreDuplicates: true })
        .select()
        .maybeSingle();

      if (logError) {
        alert(`실행 기록 저장 실패: ${logError.message}`);
        return;
      }

      if (isCompleted) {
        const { error: statusError } = await supabase
          .from("plans")
          .update({ status: "완료", updated_at: new Date().toISOString() })
          .eq("id", plan.id);

        if (statusError) {
          alert(`완료 상태 변경 실패: ${statusError.message}`);
          return;
        }
      }

      clearIdempotencyKey(execActionId);
      await loadAllData();
      dialog.close();
    }
  });

  // 회고 폼 (계획당 1회)
  const noteInput = el("textarea", {
  rows: "2",
  value: existingReview?.reflection_note || "",
  placeholder: "회고 메모"
});
  const impInput = el("input", {
    type: "text",
    value: existingReview ? existingReview.next_plan_improvement : "",
    placeholder: "다음 계획에 반영할 개선점"
  });
  const revActionId = `rev-${plan.id}`;
  const btnSaveReview = el("button", {
  type: "button",
  textContent: existingReview ? "회고 수정" : "회고 저장",
  onClick: async () => {
    const nextImprovement = impInput.value.trim();
    if (!nextImprovement) {
      alert("다음 계획에 반영할 개선점을 입력해 주세요.");
      return;
    }

    const key = existingReview?.idempotency_key || getIdempotencyKey(revActionId);
    const { error: revError } = await supabase
      .from("reviews")
      .upsert({
        plan_id: plan.id,
        idempotency_key: key,
        reflection_note: noteInput.value.trim() || null,
        next_plan_improvement: nextImprovement
      }, { onConflict: "plan_id" });

    if (revError) {
      alert(`회고 저장 실패: ${revError.message}`);
      return;
    }

    clearIdempotencyKey(revActionId);
    await loadAllData();
    dialog.close();
  }
});

  const reviewCard = el("div", { className: "review-detail-card" }, [
  el("h4", { textContent: "저장된 회고 노트" }),
  renderReviewSummaryNode(existingReview)
]);

  content.replaceChildren(
    el("h3", { textContent: plan.success_criteria }),
    el("h4", { textContent: "계획 수정" }),
    el("div", { className: "grid-form" }, [
      el("label", {}, ["성공 기준", editCriteria]),
      el("label", {}, ["예상 시간(분)", editEst]),
      el("label", {}, ["우선순위", editPriority]),
      el("div", { className: "full-width" }, [btnSaveEdit])
    ]),
    el("h4", { textContent: "수정 전 이력" }),
    el("ul", {},
      (histories || []).length
        ? histories.map((h) =>
            el("li", {
              textContent: `${h.changed_at.slice(0, 16)} | 이전 기준: ${h.prev_success_criteria} (${h.prev_estimated_minutes}분, ${h.prev_priority})`
            })
          )
        : [el("li", { textContent: "수정 이력이 없습니다." })]
    ),
    el("h4", { textContent: "실행 기록 추가 (Do)" }),
    el("div", { className: "grid-form" }, [
      el("label", {}, ["시작 시각", startInput]),
      el("label", {}, ["종료 시각", endInput]),
      el("label", {}, ["실제 소요 시간(분)", actualInput]),
      el("label", {}, ["막힘 사유", blockerInput]),
      el("label", {}, ["완료 처리", completeCheck]),
      el("div", { className: "full-width" }, [btnAddLog])
    ]),
    el("ul", {},
      planLogs.map((l) =>
        el("li", {
          textContent: `실제 ${l.actual_minutes}분 | 완료: ${l.is_completed ? "예" : "아니오"}${l.blocker_reason ? ` | 막힘: ${l.blocker_reason}` : ""}`
        })
      )
    ),
    reviewCard,
    el("h4", { textContent: "회고 및 다음 개선점 (See)" }),
    el("div", { className: "grid-form" }, [
      el("label", { className: "full-width" }, ["회고 메모", noteInput]),
      el("label", { className: "full-width" }, ["다음 계획에 반영할 개선점", impInput]),
      el("div", { className: "full-width" }, [btnSaveReview])
    ])
  );

  dialog.showModal();
}

document.getElementById("plan-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const payload = {
    category: document.getElementById("plan-category").value,
    period_type: document.getElementById("plan-period-type").value,
    start_date: document.getElementById("plan-start-date").value,
    end_date: document.getElementById("plan-end-date").value,
    priority: document.getElementById("plan-priority").value,
    estimated_minutes: Number(document.getElementById("plan-estimated-minutes").value),
    success_criteria: document.getElementById("plan-success-criteria").value.trim(),
    status: "진행전"
  };
  const { error } = await supabase.from("plans").insert(payload);
  if (!error) {
    e.target.reset();
    await loadAllData();
  }
});

document.getElementById("search-input").addEventListener("input", (e) => {
  state.search = e.target.value;
  renderPlans();
});
document.getElementById("filter-category").addEventListener("change", (e) => {
  state.category = e.target.value;
  renderPlans();
});
document.getElementById("filter-status").addEventListener("change", (e) => {
  state.status = e.target.value;
  renderPlans();
});
document.getElementById("sort-select").addEventListener("change", (e) => {
  state.sort = e.target.value;
  renderPlans();
});
document.getElementById("btn-reset-filters").addEventListener("click", () => {
  state.search = "";
  state.category = "";
  state.status = "";
  state.drilldown = null;
  document.getElementById("search-input").value = "";
  document.getElementById("filter-category").value = "";
  document.getElementById("filter-status").value = "";
  renderPlans();
});
document.getElementById("btn-apply-period").addEventListener("click", () => {
  state.periodStart = document.getElementById("period-start").value;
  state.periodEnd = document.getElementById("period-end").value;
  renderSummary();
  renderPlans();
});
document.getElementById("btn-close-dialog").addEventListener("click", () => {
  document.getElementById("detail-dialog").close();
});

loadAllData();
