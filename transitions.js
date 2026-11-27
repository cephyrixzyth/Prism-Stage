import { curveAt } from './cue-timing.js';

// Draws one transition frame into `brush` (a 2D context of size w×h):
// `from` is the outgoing image, `to` the incoming one, p runs 0 → 1.
export function drawTransition(brush, from, to, p, type = 'fade', curve = 'linear', w, h) {
  const k = curveAt(curve, p);
  brush.save();
  switch (type) {
    case 'dip-black':
    case 'dip-white': {
      brush.fillStyle = type === 'dip-black' ? '#000' : '#fff';
      brush.fillRect(0, 0, w, h);
      brush.globalAlpha = k < 0.5 ? 1 - k * 2 : (k - 0.5) * 2;
      brush.drawImage(k < 0.5 ? from : to, 0, 0, w, h);
      break;
    }
    case 'wipe-left':
    case 'wipe-right':
    case 'wipe-down': {
      brush.drawImage(from, 0, 0, w, h);
      brush.beginPath();
      if (type === 'wipe-left') brush.rect(w * (1 - k), 0, w * k, h);
      else if (type === 'wipe-right') brush.rect(0, 0, w * k, h);
      else brush.rect(0, 0, w, h * k);
      brush.clip();
      brush.drawImage(to, 0, 0, w, h);
      break;
    }
    case 'iris': {
      brush.drawImage(from, 0, 0, w, h);
      brush.beginPath();
      brush.arc(w / 2, h / 2, Math.hypot(w, h) * 0.5 * k, 0, Math.PI * 2);
      brush.clip();
      brush.drawImage(to, 0, 0, w, h);
      break;
    }
    case 'slide': {
      brush.drawImage(from, -w * k, 0, w, h);
      brush.drawImage(to, w * (1 - k), 0, w, h);
      break;
    }
    default: {
      brush.drawImage(from, 0, 0, w, h);
      brush.globalAlpha = k;
      brush.drawImage(to, 0, 0, w, h);
    }
  }
  brush.restore();
}
