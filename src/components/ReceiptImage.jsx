// 영수증 사진과 '보기' 링크 (비공개 보관함용)
import React, { useState, useEffect } from 'react';
import { receiptUrl } from '../store';

export function ReceiptImage({ src, open, ...rest }) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    let on = true;
    receiptUrl(src).then(u => { if (on) setUrl(u); });
    return () => { on = false; };
  }, [src]);
  if (!url) return null;
  return <img {...rest} src={url} onClick={open ? () => window.open(url, '_blank', 'noopener') : rest.onClick} />;
}

export function ReceiptLink({ src, children, ...rest }) {
  const go = async (e) => {
    e.preventDefault();
    const w = window.open('', '_blank');   // 누른 순간 창을 열어야 팝업 차단에 안 걸린다
    const u = await receiptUrl(src);
    if (w && u) { w.opener = null; w.location.href = u; } else if (w) w.close();
  };
  return <a href="#" onClick={go} {...rest}>{children}</a>;
}
