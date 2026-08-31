// ============================================
// 영수증 ↔ 지출 자동 매칭 엔진
//
// 설계 원칙:
//   1. 확실한 것만 자동 연결 (모호하면 사람에게)
//   2. 1:1 배정 보장 (영수증 하나 = 지출 하나)
//   3. 왜 연결했는지 근거 제시
//   4. 되돌리기 가능
//
// 점수 체계 (100점 만점):
//   날짜   최대 40점
//   금액   최대 45점  ← 가장 신뢰도 높음
//   거래처 최대 15점
// ============================================

// ─────────────────────────────────────────────
// 상수
// ─────────────────────────────────────────────

// 결제대행사 (실제 가맹점명을 알 수 없음)
const PAYMENT_GATEWAYS = [
  '네이버페이', '네이버 페이', 'NAVERPAY', 'NAVER PAY',
  '카카오페이', '카카오 페이', 'KAKAOPAY', 'KAKAO PAY',
  '토스페이', '토스', 'TOSS', 'TOSSPAY',
  '페이코', 'PAYCO',
  '스마일페이', 'SMILEPAY',
  '쿠팡페이', 'COUPANGPAY',
  '삼성페이', 'SAMSUNGPAY',
  'PAYPAL', '페이팔',
];

// 법인격 표기
const CORP_PREFIXES = [
  '주식회사', '유한회사', '합자회사', '합명회사', '유한책임회사',
  '재단법인', '사단법인', '의료법인', '학교법인', '사회복지법인',
  '\\(주\\)', '\\(유\\)', '\\(합\\)', '\\(재\\)', '\\(사\\)', '\\(株\\)',
  '㈜', '㈔', '㈕',
  'CO\\.,?\\s*LTD\\.?', 'LTD\\.?', 'INC\\.?', 'CORP\\.?', 'CO\\.?',
];

// ── 성능: 정규식 미리 컴파일 (매번 new RegExp 하면 매우 느림) ──
const CORP_HEAD_RE = CORP_PREFIXES.map(p => new RegExp(`^${p}\\s*`, 'i'));
const CORP_TAIL_RE = CORP_PREFIXES.map(p => new RegExp(`\\s*${p}$`, 'i'));
const PUNCT_RE = /[\s\-_.,()[\]{}/\\|·ㆍ&#*+~"'`^:;!?]/g;
const BRANCH_SUFFIX_RE = /(점|지점|支店|STORE|BRANCH)$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}/;

// ── 성능: 정규화 결과 캐시 (같은 거래처명이 반복 등장하므로 효과 큼) ──
const normCache = new Map();
const NORM_CACHE_MAX = 5000;

// 자동 연결 임계값
export const THRESHOLDS = {
  AUTO_SAFE: 90,        // 이 점수 이상이면 안전하게 자동 연결
  AUTO_CAUTION: 75,     // 이 점수 이상이면 자동 연결하되 주의 표시
  MIN_CANDIDATE: 55,    // 이 점수 미만은 후보에서 제외
  AMBIGUITY_GAP: 10,    // 1등과 2등 점수 차가 이 값 이하면 모호로 판정
};

// ─────────────────────────────────────────────
// 문자열 정규화
// ─────────────────────────────────────────────

/**
 * 어떤 값이든 안전하게 문자열로 변환
 * 숫자, null, undefined, 객체 등 모든 입력 방어
 */
function safeStr(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return '';
}

/**
 * 거래처명을 비교 가능한 형태로 정규화
 * "(주)우아한형제" → "우아한형제"
 * "우지커피 평택"  → "우지커피평택"
 */
export function normalizeMerchant(raw) {
  const str = safeStr(raw);
  if (!str) return '';

  // 캐시 조회
  const cached = normCache.get(str);
  if (cached !== undefined) return cached;

  let s = str.trim().toUpperCase();

  // 1) 법인격 제거 (앞뒤 모두) - 미리 컴파일된 정규식 사용
  for (let i = 0; i < CORP_HEAD_RE.length; i++) {
    s = s.replace(CORP_HEAD_RE[i], '');
    s = s.replace(CORP_TAIL_RE[i], '');
  }

  // 2) 특수문자/공백 제거
  s = s.replace(PUNCT_RE, '');

  // 캐시 저장 (메모리 제한)
  if (normCache.size >= NORM_CACHE_MAX) normCache.clear();
  normCache.set(str, s);

  return s;
}

/**
 * 지점명까지 제거한 "핵심 상호"
 * "우지커피평택" → "우지커피"
 */
export function coreMerchant(normalized) {
  if (!normalized) return '';
  // 흔한 지점 접미 제거 (지역명은 제거하지 않음 - 오탐 위험, 부분일치로 처리)
  return normalized.replace(BRANCH_SUFFIX_RE, '');
}

/**
 * 결제대행사인지 판별
 */
// 결제대행사 정규화 결과를 모듈 로드 시 1회만 계산
let PG_NORMALIZED = null;
function getPgNormalized() {
  if (PG_NORMALIZED === null) {
    PG_NORMALIZED = PAYMENT_GATEWAYS
      .map(g => normalizeMerchant(g))
      .filter(Boolean)
      // 긴 것부터 검사해야 정확 (예: "네이버페이" 먼저, "토스" 나중)
      .sort((a, b) => b.length - a.length);
  }
  return PG_NORMALIZED;
}

export function isPaymentGateway(raw) {
  if (!raw) return false;
  const n = normalizeMerchant(raw);
  if (!n) return false;
  const list = getPgNormalized();
  for (let i = 0; i < list.length; i++) {
    if (n === list[i] || n.startsWith(list[i])) return true;
  }
  return false;
}

/**
 * Dice 계수 (bigram 기반 유사도) - 한국어에 적합
 * 0.0 ~ 1.0
 */
export function diceSimilarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) {
    return a === b ? 1 : 0;
  }

  const bigrams = (s) => {
    const arr = [];
    for (let i = 0; i < s.length - 1; i++) arr.push(s.slice(i, i + 2));
    return arr;
  };

  const A = bigrams(a);
  const B = bigrams(b);

  // 멀티셋 교집합
  const bMap = new Map();
  for (const g of B) bMap.set(g, (bMap.get(g) || 0) + 1);

  let hits = 0;
  for (const g of A) {
    const c = bMap.get(g) || 0;
    if (c > 0) { hits++; bMap.set(g, c - 1); }
  }

  return (2 * hits) / (A.length + B.length);
}

// ─────────────────────────────────────────────
// 점수 계산
// ─────────────────────────────────────────────

/**
 * 날짜 차이 (일 단위, 절대값)
 * 잘못된 날짜면 null 반환
 */
// 날짜 → 일련번호 캐시 (같은 날짜가 반복 등장)
const dayNumCache = new Map();
const DAY_CACHE_MAX = 3000;

/**
 * 날짜를 일 단위 정수로 변환 (인덱싱 + 차이 계산용)
 * 잘못된 날짜면 null
 */
function dateToDayNumber(d) {
  const s = safeStr(d).trim();
  if (!s) return null;

  const cached = dayNumCache.get(s);
  if (cached !== undefined) return cached;

  if (!DATE_RE.test(s)) {
    if (dayNumCache.size < DAY_CACHE_MAX) dayNumCache.set(s, null);
    return null;
  }
  const t = Date.parse(`${s.slice(0, 10)}T00:00:00Z`);
  const result = Number.isNaN(t) ? null : Math.floor(t / 86400000);

  if (dayNumCache.size >= DAY_CACHE_MAX) dayNumCache.clear();
  dayNumCache.set(s, result);
  return result;
}

export function dayDiff(d1, d2) {
  const n1 = dateToDayNumber(d1);
  const n2 = dateToDayNumber(d2);
  if (n1 === null || n2 === null) return null;
  return Math.abs(n1 - n2);
}

/**
 * 날짜 점수 (최대 40점)
 */
export function scoreDate(receiptDate, expenseDate) {
  const diff = dayDiff(receiptDate, expenseDate);
  if (diff === null) return { score: 0, diff: null, reason: '날짜 없음' };
  if (diff === 0) return { score: 40, diff, reason: '같은 날' };
  if (diff === 1) return { score: 32, diff, reason: '1일 차이' };
  if (diff === 2) return { score: 20, diff, reason: '2일 차이' };
  if (diff === 3) return { score: 10, diff, reason: '3일 차이' };
  return { score: 0, diff, reason: `${diff}일 차이 (제외)` };
}

/**
 * 금액 점수 (최대 45점)
 */
export function scoreAmount(receiptAmount, expenseAmount) {
  const a = Number(receiptAmount) || 0;
  const b = Number(expenseAmount) || 0;

  // 영수증 금액이 입력 안 된 경우 → 판단 불가 (중립 0점, 제외는 안 함)
  if (a === 0) return { score: 0, diff: null, reason: '영수증 금액 미입력' };
  if (b === 0) return { score: 0, diff: null, reason: '지출 금액 없음' };

  const diff = Math.abs(a - b);
  const base = Math.max(a, b);
  const pct = base > 0 ? (diff / base) * 100 : 100;

  if (diff < 1) return { score: 45, diff, pct: 0, reason: '금액 일치' };
  if (pct <= 0.5) return { score: 30, diff, pct, reason: `${diff.toLocaleString()}원 차이 (0.5% 이내)` };
  if (pct <= 1) return { score: 15, diff, pct, reason: `${diff.toLocaleString()}원 차이 (1% 이내)` };
  return { score: 0, diff, pct, reason: `${diff.toLocaleString()}원 차이 (제외)` };
}

/**
 * 거래처 점수 (최대 15점)
 */
export function scoreMerchant(receiptClient, expenseClient) {
  const rRaw = safeStr(receiptClient).trim();
  const eRaw = safeStr(expenseClient).trim();

  // 영수증 거래처 미입력 → 판단 불가 (중립)
  if (!rRaw) return { score: 3, reason: '영수증 거래처 미입력 (중립)', neutral: true };

  // 지출 쪽이 결제대행사면 실제 가맹점을 알 수 없음 → 중립
  if (isPaymentGateway(eRaw)) {
    return { score: 3, reason: `결제대행사(${eRaw}) - 상호 비교 불가 (중립)`, neutral: true, gateway: true };
  }

  if (!eRaw) return { score: 3, reason: '지출 거래처 미입력 (중립)', neutral: true };

  const rn = normalizeMerchant(rRaw);
  const en = normalizeMerchant(eRaw);

  if (!rn || !en) return { score: 3, reason: '정규화 후 빈 문자열 (중립)', neutral: true };

  // 완전 일치
  if (rn === en) return { score: 15, reason: '거래처 일치' };

  // 핵심 상호 일치 ("우지커피점" vs "우지커피")
  const rc = coreMerchant(rn);
  const ec = coreMerchant(en);
  if (rc && ec && rc === ec) return { score: 15, reason: '거래처 일치 (지점명 제외)' };

  // 포함 관계 ("우지커피" ⊂ "우지커피평택")
  if (rn.length >= 2 && en.length >= 2) {
    if (rn.includes(en) || en.includes(rn)) {
      return { score: 12, reason: '거래처 부분 일치' };
    }
  }

  // 유사도
  const sim = diceSimilarity(rn, en);
  if (sim >= 0.8) return { score: 10, reason: `거래처 유사 (${Math.round(sim * 100)}%)`, sim };
  if (sim >= 0.6) return { score: 5, reason: `거래처 약간 유사 (${Math.round(sim * 100)}%)`, sim };

  return { score: 0, reason: '거래처 불일치', sim };
}

/**
 * 영수증 1건 ↔ 지출 1건 종합 점수
 */
export function scorePair(receipt, expense) {
  const d = scoreDate(receipt.date, expense.date);
  const a = scoreAmount(receipt.amount, expense.amount);
  const m = scoreMerchant(receipt.client, expense.client);

  // 하드 필터: 날짜가 3일을 초과하거나 금액이 1%를 초과하면 후보 제외
  const rejected =
    d.score === 0 && d.diff !== null ? '날짜 차이 초과' :
    a.score === 0 && a.diff !== null && a.diff >= 1 ? '금액 차이 초과' :
    null;

  const total = d.score + a.score + m.score;

  return {
    total,
    rejected,
    date: d,
    amount: a,
    merchant: m,
    // 근거 문자열 (사용자에게 보여줄 용도)
    reasons: [d.reason, a.reason, m.reason].filter(Boolean),
  };
}

// ─────────────────────────────────────────────
// 1:1 배정 알고리즘
// ─────────────────────────────────────────────

/**
 * 영수증 목록과 지출 목록을 받아 최적 1:1 매칭을 계산
 *
 * @param {Array} receipts - 미연결 영수증 [{ id, date, amount, client, image_url }]
 * @param {Array} expenses - 영수증 없는 지출 [{ id, date, amount, client }]
 * @returns {{ auto: Array, ambiguous: Array, unmatched: Array, stats: Object }}
 */
export function computeMatches(receipts, expenses) {
  const validReceipts = (receipts || []).filter(r => r && r.id && !r.linked);
  const validExpenses = (expenses || []).filter(e => e && e.id && !e.image_url);

  // ── 성능 최적화: 날짜 버킷 인덱스 ──
  // 날짜가 3일 넘게 차이나면 어차피 제외되므로,
  // 전체 조합(N×M)을 도는 대신 ±3일 범위의 지출만 검사한다.
  // 예: 영수증 200 × 지출 2000 → 40만 쌍이 아니라 수천 쌍만 계산
  const expByDay = new Map();
  const expNoDate = [];
  for (const e of validExpenses) {
    const dn = dateToDayNumber(e.date);
    if (dn === null) { expNoDate.push(e); continue; }
    if (!expByDay.has(dn)) expByDay.set(dn, []);
    expByDay.get(dn).push(e);
  }

  // 1) 후보 쌍의 점수 계산 (날짜 근접 + 하드 필터 통과)
  const pairs = [];
  const MAX_DAY_GAP = 3; // scoreDate에서 3일 초과는 0점 → 후보 제외

  for (const r of validReceipts) {
    const rdn = dateToDayNumber(r.date);

    // 검사 대상 지출 목록 결정
    let candidates;
    if (rdn === null) {
      // 영수증 날짜가 없으면 전체 검사 (드문 경우)
      candidates = validExpenses;
    } else {
      candidates = [];
      for (let off = -MAX_DAY_GAP; off <= MAX_DAY_GAP; off++) {
        const bucket = expByDay.get(rdn + off);
        if (bucket) candidates.push(...bucket);
      }
      // 날짜 없는 지출도 포함 (점수는 낮게 나올 것)
      if (expNoDate.length > 0) candidates.push(...expNoDate);
    }

    for (const e of candidates) {
      const s = scorePair(r, e);
      if (s.rejected) continue;
      if (s.total < THRESHOLDS.MIN_CANDIDATE) continue;
      pairs.push({ receiptId: r.id, expenseId: e.id, receipt: r, expense: e, score: s });
    }
  }

  // 2) 점수 내림차순 정렬 (동점이면 날짜차 작은 순 → 금액차 작은 순)
  pairs.sort((p, q) => {
    if (q.score.total !== p.score.total) return q.score.total - p.score.total;
    const pd = p.score.date.diff ?? 999;
    const qd = q.score.date.diff ?? 999;
    if (pd !== qd) return pd - qd;
    const pa = p.score.amount.diff ?? Infinity;
    const qa = q.score.amount.diff ?? Infinity;
    return pa - qa;
  });

  // 3) 영수증별 후보 목록 (모호성 판정용)
  const byReceipt = new Map();
  for (const p of pairs) {
    if (!byReceipt.has(p.receiptId)) byReceipt.set(p.receiptId, []);
    byReceipt.get(p.receiptId).push(p);
  }
  // 지출별 후보 목록 (역방향 모호성 판정용)
  const byExpense = new Map();
  for (const p of pairs) {
    if (!byExpense.has(p.expenseId)) byExpense.set(p.expenseId, []);
    byExpense.get(p.expenseId).push(p);
  }

  // 4) 탐욕 배정 (점수 높은 순)
  const usedReceipts = new Set();
  const usedExpenses = new Set();
  const assigned = [];

  for (const p of pairs) {
    if (usedReceipts.has(p.receiptId)) continue;
    if (usedExpenses.has(p.expenseId)) continue;
    usedReceipts.add(p.receiptId);
    usedExpenses.add(p.expenseId);
    assigned.push(p);
  }

  // 5) 배정된 쌍의 모호성 검사
  const auto = [];
  const ambiguous = [];

  for (const p of assigned) {
    // 이 영수증의 다른 후보들 중 점수가 비슷한 게 있는지
    const rCandidates = (byReceipt.get(p.receiptId) || []).filter(c => c.expenseId !== p.expenseId);
    const eCandidates = (byExpense.get(p.expenseId) || []).filter(c => c.receiptId !== p.receiptId);

    const rRunnerUp = rCandidates.length > 0 ? rCandidates[0].score.total : -Infinity;
    const eRunnerUp = eCandidates.length > 0 ? eCandidates[0].score.total : -Infinity;

    const rGap = p.score.total - rRunnerUp;
    const eGap = p.score.total - eRunnerUp;
    const minGap = Math.min(rGap, eGap);

    // 완벽 매칭 판정: 날짜 정확 + 금액 정확
    // 이보다 나은 답이 존재할 수 없으므로 2등과 격차가 작아도 자동 연결
    const isPerfect = p.score.date.diff === 0 && p.score.amount.score === 45;

    // 완벽 매칭이면서 2등도 동점 완벽 매칭인 경우만 진짜 모호
    // (같은 날 같은 금액 같은 거래처가 2건 이상 = 사람이 봐야 함)
    const trueTie = isPerfect && (
      (rCandidates.length > 0 && rCandidates[0].score.total === p.score.total &&
       rCandidates[0].score.date.diff === 0 && rCandidates[0].score.amount.score === 45) ||
      (eCandidates.length > 0 && eCandidates[0].score.total === p.score.total &&
       eCandidates[0].score.date.diff === 0 && eCandidates[0].score.amount.score === 45)
    );

    const isAmbiguous = isPerfect ? trueTie : (minGap <= THRESHOLDS.AMBIGUITY_GAP);
    const meetsThreshold = p.score.total >= THRESHOLDS.AUTO_CAUTION;

    const item = {
      ...p,
      isPerfect,
      confidence: isPerfect ? 'high' : (p.score.total >= THRESHOLDS.AUTO_SAFE ? 'high' : 'medium'),
      gap: minGap === Infinity || minGap === -Infinity ? null : minGap,
      competitorCount: rCandidates.length + eCandidates.length,
      alternatives: {
        forReceipt: rCandidates.slice(0, 3),
        forExpense: eCandidates.slice(0, 3),
      },
    };

    if (meetsThreshold && !isAmbiguous) {
      auto.push(item);
    } else {
      item.ambiguityReason = !meetsThreshold
        ? `점수 부족 (${p.score.total}점 < ${THRESHOLDS.AUTO_CAUTION}점)`
        : trueTie
          ? '같은 날짜·금액의 거래가 여러 건 있어 구분 불가'
          : `비슷한 후보 존재 (2등과 ${minGap}점 차)`;
      ambiguous.push(item);
    }
  }

  // 6) 매칭 안 된 영수증
  const matchedReceiptIds = new Set([...auto, ...ambiguous].map(x => x.receiptId));
  const unmatched = validReceipts.filter(r => !matchedReceiptIds.has(r.id));

  return {
    auto,
    ambiguous,
    unmatched,
    stats: {
      totalReceipts: validReceipts.length,
      totalExpenses: validExpenses.length,
      autoCount: auto.length,
      ambiguousCount: ambiguous.length,
      unmatchedCount: unmatched.length,
      highConfidence: auto.filter(x => x.confidence === 'high').length,
      mediumConfidence: auto.filter(x => x.confidence === 'medium').length,
    },
  };
}

/**
 * 특정 영수증에 대한 지출 후보 목록 (수동 선택용)
 * 점수 높은 순으로 정렬해서 반환
 */
export function rankExpensesForReceipt(receipt, expenses, limit = 20) {
  const results = [];
  for (const e of expenses || []) {
    if (!e || e.image_url) continue;
    const s = scorePair(receipt, e);
    results.push({ expense: e, score: s });
  }
  results.sort((a, b) => b.score.total - a.score.total);
  return results.slice(0, limit);
}

/**
 * 특정 지출에 대한 영수증 후보 목록 (수동 선택용)
 */
export function rankReceiptsForExpense(expense, receipts, limit = 20) {
  const results = [];
  for (const r of receipts || []) {
    if (!r || r.linked) continue;
    const s = scorePair(r, expense);
    results.push({ receipt: r, score: s });
  }
  results.sort((a, b) => b.score.total - a.score.total);
  return results.slice(0, limit);
}
