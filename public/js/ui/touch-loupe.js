const loupe = document.createElement('canvas');
loupe.width = loupe.height = 240;
loupe.setAttribute('aria-hidden', 'true');
Object.assign(loupe.style, {
    position: 'fixed',
    display: 'none',
    pointerEvents: 'none',
    zIndex: '1000',
    width: '120px',
    height: '120px',
    maxHeight: 'none',
    borderRadius: '50%',
    background: 'white',
    boxShadow: '0 0 0 2px white, 0 3px 12px #0006'
});
document.body.appendChild(loupe);

export function hideTouchLoupe() {
    loupe.style.display = 'none';
}

export function showTouchLoupe(canvas, point, diameter, overlay = null, overlayAlpha = 0.35) {
    if (!canvas?.width || !canvas.height || !Number.isFinite(diameter) || diameter <= 0) {
        hideTouchLoupe();
        return;
    }

    const ctx = loupe.getContext('2d');
    const span = Math.max(48, diameter * 1.5);
    const sourceX = point.x - span / 2;
    const sourceY = point.y - span / 2;
    const radius = diameter * 120 / span;
    ctx.clearRect(0, 0, loupe.width, loupe.height);
    ctx.drawImage(canvas, sourceX, sourceY, span, span, 0, 0, loupe.width, loupe.height);
    if (overlay && overlay.width === canvas.width && overlay.height === canvas.height) {
        ctx.save();
        ctx.globalAlpha = overlayAlpha;
        ctx.drawImage(overlay, sourceX, sourceY, span, span, 0, 0, loupe.width, loupe.height);
        ctx.restore();
    }

    ctx.beginPath();
    ctx.arc(120, 120, radius, 0, Math.PI * 2);
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(255,255,255,0.95)';
    ctx.stroke();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(15,23,42,0.95)';
    ctx.stroke();

    const left = Math.max(6, Math.min(window.innerWidth - 126, point.clientX - 60));
    const top = point.clientY >= 166 ? point.clientY - 160 : point.clientY + 48;
    loupe.style.left = left + 'px';
    loupe.style.top = Math.min(top, window.innerHeight - 126) + 'px';
    loupe.style.display = 'block';
}
