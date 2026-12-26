// ============================================
// 영수증 자동 매칭 모달
//
// 흐름:
//   1. 매칭 계산 → 결과 미리보기
//   2. 사용자가 체크박스로 취사선택
//   3. "선택 항목 연결" 클릭 → 일괄 적용
//   4. 결과 리포트 (되돌리기 가능)
// ============================================

import React, { useState, useMemo, useEffect } from 'react';
import { ReceiptImage } from './ReceiptImage';
import { C } from '../config';
import { fmt } from '../utils';
import { computeMatches, THRESHOLDS } from '../receiptMatcher';

export default function AutoMatchModal({ receipts, expenses, onClose, onApply, S }) {
  const [step, setStep] = useState('preview'); // preview | applying | done
  const [selected, setSelected] = useState(new Set());
  const [includeAmbiguous, setIncludeAmbiguous] = useState(false);
  const [progress, setProgress] = useState({ current: 0, total: 0 });
  const [applyResult, setApplyResult] = useState(null);
  const [expandedItem, setExpandedItem] = useState(null);

  // 매칭 계산 (무거우므로 1회만)
  const matches = useMemo(() => computeMatches(receipts, expenses), [receipts, expenses]);

  // 초기 선택: 자동 매칭 항목 전부 체크
  useEffect(() => {
    setSelected(new Set(matches.auto.map(m => `${m.receiptId}|${m.expenseId}`)));
  }, [matches]);

  const key = (m) => `${m.receiptId}|${m.expenseId}`;

  const toggle = (m) => {
    const k = key(m);
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k); else next.add(k);
      return next;
    });
  };

  const toggleAll = (list, on) => {
    setSelected(prev => {
      const next = new Set(prev);
      for (const m of list) {
        if (on) next.add(key(m)); else next.delete(key(m));
      }
      return next;
    });
  };

  const visibleList = includeAmbiguous ? [...matches.auto, ...matches.ambiguous] : matches.auto;
  const selectedItems = visibleList.filter(m => selected.has(key(m)));

  const handleApply = async () => {
    if (selectedItems.length === 0) return;
    if (!confirm(`${selectedItems.length}건을 연결하시겠습니까?\n\n연결 후에도 개별적으로 해제할 수 있습니다.`)) return;

    setStep('applying');
    setProgress({ current: 0, total: selectedItems.length });

    const succeeded = [];
    const failed = [];

    for (let i = 0; i < selectedItems.length; i++) {
      const m = selectedItems[i];
      setProgress({ current: i + 1, total: selectedItems.length });
      try {
        const ok = await onApply(m.expenseId, m.receipt);
        if (ok) succeeded.push(m); else failed.push({ item: m, error: '저장 실패' });
      } catch (e) {
        failed.push({ item: m, error: e.message || '알 수 없는 오류' });
      }
    }

    setApplyResult({ succeeded, failed });
    setStep('done');
  };

  // ─── 매칭 카드 1개 렌더 ───
  const MatchCard = ({ m, isAmbiguous }) => {
    const k = key(m);
    const checked = selected.has(k);
    const isExpanded = expandedItem === k;

    const badgeColor = isAmbiguous ? C.warn : (m.confidence === 'high' ? C.ok : C.ac);
    const badgeText = isAmbiguous ? '확인 필요' : (m.isPerfect ? '완벽 일치' : m.confidence === 'high' ? '높은 신뢰도' : '보통 신뢰도');

    return (
      <div style={{
        border: `1px solid ${checked ? badgeColor + '66' : C.bd}`,
        background: checked ? badgeColor + '0d' : C.sf2,
        borderRadius: 10, padding: 12, marginBottom: 8,
      }}>
        <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
          <input type="checkbox" checked={checked} onChange={() => toggle(m)}
            style={{ marginTop: 3, width: 16, height: 16, cursor: 'pointer', flexShrink: 0 }} />

          {m.receipt.image_url && (
            <ReceiptImage src={m.receipt.image_url} alt="" style={{ width: 44, height: 44, objectFit: 'cover', borderRadius: 6, border: `1px solid ${C.bd}`, flexShrink: 0 }} />
          )}

          <div style={{ flex: 1, minWidth: 0 }}>
            {/* 상단: 배지 + 점수 */}
            <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 5, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 10, fontWeight: 700, color: badgeColor, background: badgeColor + '22', padding: '2px 7px', borderRadius: 4 }}>
                {badgeText}
              </span>
              <span style={{ fontSize: 10, color: C.txm }}>{m.score.total}점</span>
              {isAmbiguous && <span style={{ fontSize: 10, color: C.warn }}>· {m.ambiguityReason}</span>}
            </div>

            {/* 연결 내용 */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr auto 1fr', gap: 8, alignItems: 'center', fontSize: 12 }}>
              <div style={{ overflow: 'hidden' }}>
                <div style={{ fontSize: 10, color: C.txm, marginBottom: 1 }}>영수증</div>
                <div style={{ fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {m.receipt.client || '(거래처 없음)'}
                </div>
                <div style={{ fontSize: 11, color: C.txd }}>
                  {m.receipt.date} · ₩{fmt(m.receipt.amount || 0)}
                </div>
              </div>

              <div style={{ color: badgeColor, fontSize: 16, fontWeight: 700 }}>→</div>

              <div style={{ overflow: 'hidden' }}>
                <div style={{ fontSize: 10, color: C.txm, marginBottom: 1 }}>지출</div>
                <div style={{ fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {m.expense.client || '(사용처 없음)'}
                </div>
                <div style={{ fontSize: 11, color: C.txd }}>
                  {m.expense.date} · ₩{fmt(m.expense.amount || 0)}
                </div>
              </div>
            </div>

            {/* 근거 보기 */}
            <div style={{ marginTop: 6 }}>
              <button onClick={() => setExpandedItem(isExpanded ? null : k)}
                style={{ background: 'none', border: 'none', color: C.txm, fontSize: 10, cursor: 'pointer', padding: 0, textDecoration: 'underline' }}>
                {isExpanded ? '근거 숨기기' : '왜 이렇게 연결됐나요?'}
              </button>
              {isExpanded && (
                <div style={{ marginTop: 6, padding: 8, background: C.sf, borderRadius: 6, fontSize: 11, color: C.txd }}>
                  <div style={{ display: 'grid', gap: 3 }}>
                    <div>📅 {m.score.date.reason} <span style={{ color: C.txm }}>({m.score.date.score}점)</span></div>
                    <div>💰 {m.score.amount.reason} <span style={{ color: C.txm }}>({m.score.amount.score}점)</span></div>
                    <div>🏪 {m.score.merchant.reason} <span style={{ color: C.txm }}>({m.score.merchant.score}점)</span></div>
                    {m.gap !== null && (
                      <div style={{ color: C.txm, marginTop: 2 }}>
                        2순위 후보와 {m.gap}점 차이
                      </div>
                    )}
                  </div>
                  {m.alternatives?.forReceipt?.length > 0 && (
                    <div style={{ marginTop: 8, paddingTop: 8, borderTop: `1px solid ${C.bd}` }}>
                      <div style={{ fontSize: 10, color: C.txm, marginBottom: 3 }}>이 영수증의 다른 후보:</div>
                      {m.alternatives.forReceipt.map((alt, i) => (
                        <div key={i} style={{ fontSize: 10, color: C.txd }}>
                          · {alt.expense.client || '?'} ({alt.expense.date}, ₩{fmt(alt.expense.amount)}) — {alt.score.total}점
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  };

  // ─── 미리보기 화면 ───
  if (step === 'preview') {
    const s = matches.stats;
    return (
      <Overlay onClose={onClose}>
        <Panel>
          <Header onClose={onClose}>
            <div style={{ fontSize: 16, fontWeight: 700 }}>영수증 자동 매칭</div>
            <div style={{ fontSize: 11, color: C.txd, marginTop: 3 }}>
              미연결 영수증 {s.totalReceipts}건 · 영수증 없는 지출 {s.totalExpenses}건
            </div>
          </Header>

          {/* 요약 통계 */}
          <div style={{ display: 'flex', gap: 8, padding: '12px 20px', borderBottom: `1px solid ${C.bd}`, flexWrap: 'wrap' }}>
            <Stat label="자동 매칭" value={s.autoCount} color={C.ok} />
            <Stat label="확인 필요" value={s.ambiguousCount} color={C.warn} />
            <Stat label="매칭 없음" value={s.unmatchedCount} color={C.txm} />
          </div>

          {/* 본문 */}
          <div style={{ overflowY: 'auto', flex: 1, padding: '14px 20px' }}>
            {s.autoCount === 0 && s.ambiguousCount === 0 ? (
              <div style={{ textAlign: 'center', padding: 40, color: C.txm, fontSize: 13 }}>
                <div style={{ fontSize: 32, marginBottom: 10 }}>🔍</div>
                자동으로 연결할 수 있는 영수증이 없습니다.
                <div style={{ fontSize: 11, marginTop: 8, lineHeight: 1.6 }}>
                  영수증의 날짜와 금액이 지출 내역과 일치해야 매칭됩니다.<br />
                  보관함에서 영수증 정보를 확인해보세요.
                </div>
              </div>
            ) : (
              <>
                {/* 자동 매칭 목록 */}
                {matches.auto.length > 0 && (
                  <div style={{ marginBottom: 18 }}>
                    <SectionHeader
                      title={`자동 매칭 (${matches.auto.length}건)`}
                      desc="날짜·금액이 명확히 일치하는 항목입니다"
                      color={C.ok}
                      onAll={() => toggleAll(matches.auto, true)}
                      onNone={() => toggleAll(matches.auto, false)}
                    />
                    {matches.auto.map(m => <MatchCard key={key(m)} m={m} isAmbiguous={false} />)}
                  </div>
                )}

                {/* 확인 필요 목록 */}
                {matches.ambiguous.length > 0 && (
                  <div style={{ marginBottom: 18 }}>
                    <div style={{
                      background: C.warn + '10', border: `1px solid ${C.warn}33`,
                      borderRadius: 8, padding: 10, marginBottom: 10,
                    }}>
                      <label style={{ display: 'flex', gap: 8, alignItems: 'center', cursor: 'pointer' }}>
                        <input type="checkbox" checked={includeAmbiguous}
                          onChange={e => {
                            setIncludeAmbiguous(e.target.checked);
                            if (!e.target.checked) toggleAll(matches.ambiguous, false);
                          }}
                          style={{ width: 16, height: 16, cursor: 'pointer' }} />
                        <div>
                          <div style={{ fontSize: 12, fontWeight: 600, color: C.warn }}>
                            확인이 필요한 항목 {matches.ambiguous.length}건 보기
                          </div>
                          <div style={{ fontSize: 10, color: C.txd, marginTop: 2 }}>
                            비슷한 후보가 여러 개라 자동 연결하지 않았습니다. 직접 확인 후 선택하세요.
                          </div>
                        </div>
                      </label>
                    </div>

                    {includeAmbiguous && (
                      <>
                        <SectionHeader
                          title={`확인 필요 (${matches.ambiguous.length}건)`}
                          desc="맞는지 직접 확인해주세요"
                          color={C.warn}
                          onAll={() => toggleAll(matches.ambiguous, true)}
                          onNone={() => toggleAll(matches.ambiguous, false)}
                        />
                        {matches.ambiguous.map(m => <MatchCard key={key(m)} m={m} isAmbiguous={true} />)}
                      </>
                    )}
                  </div>
                )}

                {/* 매칭 안 된 영수증 */}
                {matches.unmatched.length > 0 && (
                  <details style={{ marginTop: 10 }}>
                    <summary style={{ cursor: 'pointer', fontSize: 12, color: C.txd, padding: '6px 0' }}>
                      매칭되지 않은 영수증 {matches.unmatched.length}건 보기
                    </summary>
                    <div style={{ marginTop: 8, padding: 10, background: C.sf2, borderRadius: 8 }}>
                      <div style={{ fontSize: 10, color: C.txm, marginBottom: 8 }}>
                        아래 영수증은 조건에 맞는 지출을 찾지 못했습니다. 보관함에서 날짜·금액을 확인하거나, 지출관리에서 직접 연결하세요.
                      </div>
                      {matches.unmatched.map(r => (
                        <div key={r.id} style={{ fontSize: 11, color: C.txd, padding: '3px 0' }}>
                          · {r.client || '(거래처 없음)'} — {r.date || '날짜 없음'} · ₩{fmt(r.amount || 0)}
                        </div>
                      ))}
                    </div>
                  </details>
                )}
              </>
            )}
          </div>

          {/* 하단 버튼 */}
          <Footer>
            <div style={{ fontSize: 12, color: C.txd }}>
              {selectedItems.length > 0
                ? <><b style={{ color: C.tx }}>{selectedItems.length}건</b> 선택됨</>
                : '연결할 항목을 선택하세요'}
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button onClick={onClose} style={btnGhost}>취소</button>
              <button onClick={handleApply} disabled={selectedItems.length === 0}
                style={{ ...S.btn, opacity: selectedItems.length === 0 ? 0.4 : 1, cursor: selectedItems.length === 0 ? 'not-allowed' : 'pointer' }}>
                {selectedItems.length}건 연결하기
              </button>
            </div>
          </Footer>
        </Panel>
      </Overlay>
    );
  }

  // ─── 적용 중 화면 ───
  if (step === 'applying') {
    const pct = progress.total > 0 ? Math.round((progress.current / progress.total) * 100) : 0;
    return (
      <Overlay>
        <Panel small>
          <div style={{ padding: 30, textAlign: 'center' }}>
            <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 16 }}>영수증 연결 중...</div>
            <div style={{ background: C.sf2, borderRadius: 8, height: 10, overflow: 'hidden', marginBottom: 10 }}>
              <div style={{ background: C.ac, height: '100%', width: `${pct}%`, transition: 'width 0.2s' }} />
            </div>
            <div style={{ fontSize: 12, color: C.txd }}>{progress.current} / {progress.total}건</div>
            <div style={{ fontSize: 11, color: C.txm, marginTop: 10 }}>창을 닫지 마세요</div>
          </div>
        </Panel>
      </Overlay>
    );
  }

  // ─── 완료 화면 ───
  const r = applyResult;
  return (
    <Overlay onClose={onClose}>
      <Panel>
        <Header onClose={onClose}>
          <div style={{ fontSize: 16, fontWeight: 700 }}>
            {r.failed.length === 0 ? '연결 완료' : '연결 완료 (일부 실패)'}
          </div>
        </Header>

        <div style={{ padding: '20px', overflowY: 'auto', flex: 1 }}>
          <div style={{ display: 'flex', gap: 10, marginBottom: 18 }}>
            <Stat label="연결 성공" value={r.succeeded.length} color={C.ok} big />
            {r.failed.length > 0 && <Stat label="실패" value={r.failed.length} color={C.no} big />}
          </div>

          {r.failed.length > 0 && (
            <div style={{ background: C.no + '10', border: `1px solid ${C.no}33`, borderRadius: 8, padding: 12, marginBottom: 14 }}>
              <div style={{ fontSize: 12, fontWeight: 600, color: C.no, marginBottom: 6 }}>실패한 항목</div>
              {r.failed.map((f, i) => (
                <div key={i} style={{ fontSize: 11, color: C.txd, padding: '2px 0' }}>
                  · {f.item.receipt.client || '?'} → {f.item.expense.client || '?'} : {f.error}
                </div>
              ))}
              <div style={{ fontSize: 10, color: C.txm, marginTop: 6 }}>
                다시 시도하거나 지출관리에서 직접 연결해주세요.
              </div>
            </div>
          )}

          {r.succeeded.length > 0 && (
            <div>
              <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 8, color: C.ok }}>연결된 항목</div>
              <div style={{ maxHeight: 300, overflowY: 'auto' }}>
                {r.succeeded.map((m, i) => (
                  <div key={i} style={{ fontSize: 11, color: C.txd, padding: '4px 0', borderBottom: `1px solid ${C.bd}` }}>
                    {m.receipt.client || '?'} ({m.receipt.date}) → {m.expense.client || '?'} ({m.expense.date}) · ₩{fmt(m.expense.amount)}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div style={{ marginTop: 16, padding: 10, background: C.sf2, borderRadius: 8, fontSize: 11, color: C.txd, lineHeight: 1.6 }}>
            잘못 연결된 항목이 있나요? 지출관리에서 해당 항목의 영수증을 클릭하면 연결을 해제할 수 있습니다.
          </div>
        </div>

        <Footer>
          <div />
          <button onClick={onClose} style={S.btn}>확인</button>
        </Footer>
      </Panel>
    </Overlay>
  );
}

// ─── 보조 컴포넌트 ───

function Overlay({ children, onClose }) {
  return (
    <div onClick={onClose}
      style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.72)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1100, padding: 20 }}>
      {children}
    </div>
  );
}

function Panel({ children, small }) {
  return (
    <div onClick={e => e.stopPropagation()}
      style={{
        background: C.sf, borderRadius: 14, border: `1px solid ${C.bd}`,
        width: '100%', maxWidth: small ? 380 : 760,
        maxHeight: '88vh', display: 'flex', flexDirection: 'column', overflow: 'hidden',
      }}>
      {children}
    </div>
  );
}

function Header({ children, onClose }) {
  return (
    <div style={{ padding: '16px 20px', borderBottom: `1px solid ${C.bd}`, display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
      <div>{children}</div>
      {onClose && <button onClick={onClose} style={{ background: 'none', border: 'none', fontSize: 20, color: C.txd, cursor: 'pointer', lineHeight: 1 }}>✕</button>}
    </div>
  );
}

function Footer({ children }) {
  return (
    <div style={{ padding: '12px 20px', borderTop: `1px solid ${C.bd}`, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
      {children}
    </div>
  );
}

function Stat({ label, value, color, big }) {
  return (
    <div style={{ flex: big ? 1 : 'none', padding: big ? '14px' : '8px 14px', background: color + '12', border: `1px solid ${color}33`, borderRadius: 8, textAlign: 'center' }}>
      <div style={{ fontSize: big ? 24 : 18, fontWeight: 800, color }}>{value}</div>
      <div style={{ fontSize: 10, color: C.txd, marginTop: 2 }}>{label}</div>
    </div>
  );
}

function SectionHeader({ title, desc, color, onAll, onNone }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, gap: 10, flexWrap: 'wrap' }}>
      <div>
        <div style={{ fontSize: 13, fontWeight: 700, color }}>{title}</div>
        <div style={{ fontSize: 10, color: C.txm }}>{desc}</div>
      </div>
      <div style={{ display: 'flex', gap: 4 }}>
        <button onClick={onAll} style={miniBtn}>전체 선택</button>
        <button onClick={onNone} style={miniBtn}>전체 해제</button>
      </div>
    </div>
  );
}

const miniBtn = {
  background: 'none', border: `1px solid ${C.bd}`, borderRadius: 5,
  padding: '3px 8px', fontSize: 10, color: C.txd, cursor: 'pointer',
};

const btnGhost = {
  background: 'none', border: `1px solid ${C.bd}`, borderRadius: 7,
  padding: '8px 16px', fontSize: 13, color: C.txd, cursor: 'pointer',
};
