import { drawTransition } from './transitions.js';
import { createArtworkPlayer } from './artwork.js';
import { createDistancePlayer, DISTANCE_PRESET } from './distance-field.js';
import { createSynth } from './synth.js';
import { createFlamePlayer } from './flame-import.js';
import { createMilkPlayer } from './milk.js';

export function makeDeck(scene, size, controls) {
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = size;
  let player, startTime, locatedAt;
  if (scene.kind === 'artwork') player = createArtworkPlayer(canvas, scene.descriptor);
  else if (scene.id === DISTANCE_PRESET.id) player = createDistancePlayer(canvas);
  else if (scene.kind === 'flame') player = createFlamePlayer(canvas, scene.descriptor);
  else if (scene.kind === 'milk') player = createMilkPlayer(canvas, scene.descriptor);
  else {
    const synth = createSynth(canvas);
    player = {
      render(t, c, a) {
        synth.render(scene.id, t, c, a);
      },
      dispose() {
        synth.dispose?.();
      },
    };
  }
  return {
    scene,
    canvas,
    controls: { ...controls },
    locate(t, elapsed) {
      locatedAt = t - elapsed;
    },
    render(t, a) {
      startTime ??= t;
      const origin = locatedAt ?? (scene.kind === 'artwork' ? startTime : 0);
      player.render(Math.max(0, t - origin), this.controls, a);
    },
    dispose() {
      player.dispose?.();
      canvas.width = 1;
      canvas.height = 1;
    },
  };
}

export function createMixer(program) {
  const ctx = program.getContext('2d', { alpha: false });
  const mix = document.createElement('canvas');
  const brush = mix.getContext('2d', { alpha: false });
  let active = null,
    outgoing = null,
    elapsed = 0,
    fadeLength = 0,
    style = { transition: 'fade', curve: 'linear' };
  function clearOutgoing() {
    outgoing?.dispose();
    outgoing = null;
  }
  // style: { transition, curve } from the cue being taken (see transitions.js).
  function take(next, seconds, nextStyle = {}) {
    style = { transition: nextStyle.transition || 'fade', curve: nextStyle.curve || 'linear' };
    if (outgoing) {
      const frozen = document.createElement('canvas');
      frozen.width = mix.width;
      frozen.height = mix.height;
      frozen.getContext('2d').drawImage(mix, 0, 0);
      clearOutgoing();
      active?.dispose();
      outgoing = {
        canvas: frozen,
        render() {},
        dispose() {
          frozen.width = 1;
        },
      };
    } else outgoing = active;
    active = next;
    elapsed = 0;
    fadeLength = seconds;
    if (!seconds) clearOutgoing();
    if (program.width !== next.canvas.width || program.height !== next.canvas.height) {
      program.width = next.canvas.width;
      program.height = next.canvas.height;
    }
    if (mix.width !== program.width || mix.height !== program.height) {
      mix.width = program.width;
      mix.height = program.height;
    }
  }
  function render(t, dt, audio, black) {
    if (!active) return;
    active.render(t, audio);
    elapsed += dt;
    if (elapsed >= fadeLength) clearOutgoing();
    if (outgoing) {
      outgoing.render(t, audio);
      drawTransition(brush, outgoing.canvas, active.canvas, elapsed / fadeLength, style.transition, style.curve, mix.width, mix.height);
    } else brush.drawImage(active.canvas, 0, 0, mix.width, mix.height);
    display(black);
  }
  function display(black) {
    if (black) {
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, program.width, program.height);
    } else ctx.drawImage(mix, 0, 0);
  }
  return {
    take,
    render,
    display,
    get active() {
      return active;
    },
    // Seconds left in the running transition (0 when none).
    get fadeRemaining() {
      return outgoing ? Math.max(0, fadeLength - elapsed) : 0;
    },
    dispose() {
      clearOutgoing();
      active?.dispose();
    },
  };
}
