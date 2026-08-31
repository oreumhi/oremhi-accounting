import React from 'react';
import { C, getTaxDeadlines } from '../config';
import { fmt, thisMonth, sumBy, filterMonth, toMonthly } from '../utils';
import { StatCard, PageTitle, BarItem, StatGrid } from '../components/ui';

export default function Dashboard({ data, S, setTab }) {
  const m = thisMonth();
  const { revenue, expenses, recurring, payroll, clients, budgets } = data;

  const revM = sumBy(filterMonth(revenue, m), 'amount');
  const expM = sumBy(filterMonth(expenses, m), 'amount');
  const payT = sumBy(payroll, 'net_pay');
  const recM = recurring.filter(r => r.active !== false).reduce((s, r) => s + toMonthly(r.amount, r.cycle), 0);
  const arT = sumBy(clients, 'ar');
  const apT = sumBy(clients, 'ap');
  const totalOut = expM + payT + recM;
  const profit = revM - totalOut;

  // 결제수단별
  const byPM = {};
  expenses.forEach(e => { const k = e.pay_method || '기타'; byPM[k] = (byPM[k] || 0) + Number(e.amount); });
  const topPM = Object.entries(byPM).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const maxPM = topPM[0]?.[1] || 1;

  // 카테고리별
  const byCat = {};
  expenses.forEach(e => { byCat[e.category] = (byCat[e.category] || 0) + Number(e.amount); });
  const topCat = Object.entries(byCat).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const maxCat = topCat[0]?.[1] || 1;

  // 세금 마감일
  const deadlines = getTaxDeadlines();

  // 예산 초과 경고
  const monthExpByCat = {};
  filterMonth(expenses, m).forEach(e => { monthExpByCat[e.category] = (monthExpByCat[e.category] || 0) + Number(e.amount); });
  const budgetWarnings = budgets.filter(b => b.active !== false).map(b => {
    const spent = monthExpByCat[b.category] || 0;
    const pct = b.monthly_limit > 0 ? (spent / b.monthly_limit) * 100 : 0;
    return { ...b, spent, pct };
  }).filter(b => b.pct >= 80);

  // 지출 TOP10 (거래처별)
  const expByClient = {};
  filterMonth(expenses, m).forEach(e => {
    const k = e.client || e.description || '기타';
    expByClient[k] = (expByClient[k] || 0) + Number(e.amount || 0);
  });
  const expTop10 = Object.entries(expByClient).sort((a, b) => b[1] - a[1]).slice(0, 10);

  // 매출 TOP10 (거래처별)
  const revByClient = {};
  filterMonth(revenue, m).forEach(r => {
    const k = r.client || r.description || '기타';
    revByClient[k] = (revByClient[k] || 0) + Number(r.amount || 0);
  });
  const revTop10 = Object.entries(revByClient).sort((a, b) => b[1] - a[1]).slice(0, 10);

  // 최근 거래
  const recent = [
    ...expenses.map(e => ({ ...e, _t: '지출', _c: C.no, _s: e.pay_method })),
    ...revenue.map(r => ({ ...r, _t: '매출', _c: C.ok, _s: '매출' })),
  ].sort((a, b) => (b.date || '').localeCompare(a.date || '')).slice(0, 6);

  // 마지막 거래내역 업로드 시간 + 경과일
  // lastUpload     : "2026-08-31 17:32" 형태 문자열 (없으면 null)
  // lastUploadDays : 오늘 기준 며칠 지났는지 (0 = 오늘, 없으면 null)
  const { lastUpload, lastUploadDays } = (() => {
    try {
      const ts = localStorage.getItem('oh_last_upload');
      if (!ts) return { lastUpload: null, lastUploadDays: null };
      const d = new Date(ts);
      if (isNaN(d.getTime())) return { lastUpload: null, lastUploadDays: null };
      const y = d.getFullYear();
      const mo = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      const h = String(d.getHours()).padStart(2, '0');
      const min = String(d.getMinutes()).padStart(2, '0');
      const days = Math.max(0, Math.floor((Date.now() - d.getTime()) / 86400000));
      return { lastUpload: `${y}-${mo}-${day} ${h}:${min}`, lastUploadDays: days };
    } catch { return { lastUpload: null, lastUploadDays: null }; }
  })();

  // 정기 정리 워크플로우 단계 정의
  // go 값이 있으면 클릭 시 해당 메뉴로 이동 (App.jsx의 탭 키와 일치해야 함)
  const flowSteps = [
    { n: 1, label: '신한은행에서 거래내역 엑셀 다운로드' },
    { n: 2, label: '거래내역 업로드에 파일 올리기', go: 'bankUpload' },
    { n: 3, label: '지출관리에서 분류 확인', go: 'expense' },
    { n: 4, label: '⚡ 영수증 자동 매칭 실행', go: 'expense' },
  ];

  // 마지막 업로드 경과일에 따른 상태 칩 (색·문구)
  const uploadStatus = lastUploadDays === null
    ? { text: '업로드 기록 없음', color: C.txm }
    : lastUploadDays === 0
      ? { text: '오늘 업로드 완료', color: C.ok }
      : lastUploadDays <= 7
        ? { text: `${lastUploadDays}일 전 업로드`, color: C.ok }
        : lastUploadDays <= 30
          ? { text: `${lastUploadDays}일 전 업로드`, color: C.warn }
          : { text: `${lastUploadDays}일 전 업로드 · 밀렸어요!`, color: C.no };

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
        <PageTitle>대시보드</PageTitle>
        {lastUpload && (
          <span style={{ fontSize: 11, color: C.txm }}>
            마지막 거래내역 업로드: {lastUpload}
          </span>
        )}
      </div>

      {/* 세금 마감 알림 */}
      {deadlines.length > 0 && (
        <div style={{ ...S.card, borderColor: C.warn + '44', background: C.warn + '08', marginBottom: 16 }}>
          <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8, color: C.warn }}>⏰ 다가오는 세금 신고 마감</div>
          {deadlines.map((d, i) => (
            <div key={i} style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0', fontSize: 12 }}>
              <span>{d.name} <span style={{ color: C.txd }}>({d.desc})</span></span>
              <span style={{ color: d.daysLeft <= 7 ? C.no : d.daysLeft <= 14 ? C.warn : C.txd, fontWeight: 600 }}>
                {d.daysLeft === 0 ? '오늘!' : `${d.daysLeft}일 남음`}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* 정기 정리 순서 (고정 워크플로우 안내) — 진형님 요청: 가끔 들어와도 헷갈리지 않도록 */}
      <div style={{ ...S.card, borderColor: C.ac + '3a', background: C.ac + '08', marginBottom: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, flexWrap: 'wrap', gap: 6 }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: C.ac }}>📋 정기 정리 순서</div>
          <span style={{ fontSize: 11, fontWeight: 600, color: uploadStatus.color, background: uploadStatus.color + '18', border: `1px solid ${uploadStatus.color}44`, padding: '3px 10px', borderRadius: 20 }}>
            {uploadStatus.text}
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
          {flowSteps.map((step, i) => (
            <React.Fragment key={step.n}>
              {i > 0 && <span style={{ color: C.txm, fontSize: 13, fontWeight: 700 }}>→</span>}
              <div
                onClick={() => { if (step.go && setTab) setTab(step.go); }}
                title={step.go ? '클릭하면 해당 화면으로 이동합니다' : undefined}
                style={{
                  display: 'flex', alignItems: 'center', gap: 7,
                  padding: '7px 12px', borderRadius: 8, fontSize: 12,
                  background: step.go ? C.sf2 : 'transparent',
                  border: `1px solid ${step.go ? C.ac + '55' : C.bd}`,
                  cursor: step.go && setTab ? 'pointer' : 'default',
                  color: C.tx,
                }}>
                <span style={{
                  width: 18, height: 18, borderRadius: '50%', flexShrink: 0,
                  background: C.ac + '22', color: C.ac, fontSize: 11, fontWeight: 700,
                  display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                }}>{step.n}</span>
                <span>{step.label}</span>
              </div>
            </React.Fragment>
          ))}
        </div>
        <div style={{ fontSize: 10, color: C.txm, marginTop: 8 }}>
          가끔 들어와도 이 순서대로만 하면 됩니다 · ②~④는 클릭하면 해당 화면으로 이동
        </div>
      </div>

      {/* 예산 초과 경고 */}
      {budgetWarnings.length > 0 && (
        <div style={{ ...S.card, borderColor: C.no + '44', background: C.no + '08', marginBottom: 16 }}>
          <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8, color: C.no }}>🚨 예산 초과 경고</div>
          {budgetWarnings.map((b, i) => (
            <div key={i} style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0', fontSize: 12 }}>
              <span>{b.category}</span>
              <span style={{ color: b.pct >= 100 ? C.no : C.warn, fontWeight: 600 }}>
                ₩{fmt(b.spent)} / ₩{fmt(b.monthly_limit)} ({Math.round(b.pct)}%)
              </span>
            </div>
          ))}
        </div>
      )}

      <StatGrid cols={4}>
        <StatCard label="이번달 매출" value={revM} color={C.ok} icon="📈" S={S} />
        <StatCard label="이번달 지출" value={totalOut} color={C.warn} icon="📉" S={S} />
        <StatCard label="이번달 순이익" value={profit} color={profit >= 0 ? C.ac : C.no} icon="💰" S={S} />
        <StatCard label="누적 매출" value={sumBy(revenue, 'amount')} color={C.cyan} icon="📊" S={S} />
      </StatGrid>
      <StatGrid cols={4}>
        <StatCard label="누적 지출" value={sumBy(expenses, 'amount')} color={C.no} icon="💸" S={S} />
        <StatCard label="미수금" value={arT} color={C.yel} icon="📥" S={S} />
        <StatCard label="미지급금" value={apT} color={C.pink} icon="📤" S={S} />
        <StatCard label="정기지출(월)" value={recM} color={C.pur} icon="🔄" S={S} />
      </StatGrid>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(260px,1fr))', gap: 12 }}>
        <div style={S.card}>
          <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 12 }}>결제수단별 지출</div>
          {topPM.length === 0 ? <div style={{ color: C.txd, textAlign: 'center', padding: 16, fontSize: 12 }}>데이터 없음</div> :
            topPM.map(([m, v]) => <BarItem key={m} label={m} value={v} maxValue={maxPM} color={C.ac} />)}
        </div>
        <div style={S.card}>
          <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 12 }}>카테고리별 지출</div>
          {topCat.length === 0 ? <div style={{ color: C.txd, textAlign: 'center', padding: 16, fontSize: 12 }}>데이터 없음</div> :
            topCat.map(([c, v]) => <BarItem key={c} label={c} value={v} maxValue={maxCat} color={C.pur} />)}
        </div>
        <div style={S.card}>
          <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 12 }}>최근 거래</div>
          {recent.length === 0 ? <div style={{ color: C.txd, textAlign: 'center', padding: 16, fontSize: 12 }}>거래 없음</div> :
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              {recent.map(r => (
                <div key={r.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '5px 8px', borderRadius: 7, background: C.sf2 }}>
                  <div><div style={{ fontSize: 12, fontWeight: 500 }}>{r.description || r.client || '-'}</div><div style={{ fontSize: 10, color: C.txd }}>{r.date}·{r._s}</div></div>
                  <div style={{ fontWeight: 600, fontSize: 12, color: r._c }}>{r._t === '매출' ? '+' : '-'}₩{fmt(r.amount)}</div>
                </div>
              ))}
            </div>}
        </div>
      </div>

      {/* TOP10 */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(260px,1fr))', gap: 12, marginTop: 12 }}>
        <div style={S.card}>
          <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 12 }}>🔥 이번달 지출 TOP10</div>
          {expTop10.length === 0 ? <div style={{ color: C.txd, textAlign: 'center', padding: 16, fontSize: 12 }}>데이터 없음</div> :
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {expTop10.map(([name, amt], i) => (
                <div key={name} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '5px 8px', borderRadius: 7, background: C.sf2 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 11, fontWeight: 700, color: i < 3 ? C.no : C.txd, width: 18 }}>{i + 1}</span>
                    <span style={{ fontSize: 12 }}>{name}</span>
                  </div>
                  <span style={{ fontSize: 12, fontWeight: 600, color: C.no }}>₩{fmt(amt)}</span>
                </div>
              ))}
            </div>}
        </div>
        <div style={S.card}>
          <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 12 }}>💰 이번달 매출 TOP10</div>
          {revTop10.length === 0 ? <div style={{ color: C.txd, textAlign: 'center', padding: 16, fontSize: 12 }}>데이터 없음</div> :
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {revTop10.map(([name, amt], i) => (
                <div key={name} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '5px 8px', borderRadius: 7, background: C.sf2 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 11, fontWeight: 700, color: i < 3 ? C.ok : C.txd, width: 18 }}>{i + 1}</span>
                    <span style={{ fontSize: 12 }}>{name}</span>
                  </div>
                  <span style={{ fontSize: 12, fontWeight: 600, color: C.ok }}>₩{fmt(amt)}</span>
                </div>
              ))}
            </div>}
        </div>
      </div>
    </div>
  );
}
