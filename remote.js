import { studioId } from './studio-id.js';
import {
  defaultNetworkSettings,
  validateNetworkSettings,
  describeSettings,
  describeReport,
  receiverReport,
  configureSender,
  sourcePool,
  PROFILES,
} from './network-stream.js';
// Pairing descriptions travel by hand. Only browser-discovered host candidates
// participate in the connection; the application needs no signaling endpoint.
const protocol = 'prism-stage-lan/1';
const label = (i) => 'Output ' + String(i + 1).padStart(2, '0');

function announcedSdp(sdp, address) {
  const ip = (address || '').trim();
  if (!ip) return sdp;
  const octets = ip.split('.');
  if (octets.length !== 4 || !octets.every((n) => /^(0|[1-9]\d{0,2})$/.test(n) && Number(n) <= 255))
    throw new Error('Use the IPv4 address assigned to this computer on the projector network.');
  const [a, b] = octets.map(Number);
  if (
    !(
      a === 10 ||
      a === 127 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254)
    )
  )
    throw new Error('Use this computer’s private IPv4 address on the projector network.');
  // Some installation networks isolate multicast DNS. Include a direct host
  // candidate for the interface the operator identified, preserving discovery.
  return sdp
    .split('\r\n')
    .map((line) => {
      if (!line.startsWith('a=candidate:')) return line;
      const fields = line.split(' ');
      if (fields[7] !== 'host' || !fields[4]?.endsWith('.local')) return line;
      fields[4] = ip;
      return line + '\r\n' + fields.join(' ');
    })
    .join('\r\n');
}

export async function localSignal(peer, type, id, address = '') {
  const description = type === 'offer' ? await peer.createOffer() : await peer.createAnswer();
  await peer.setLocalDescription(description);
  if (peer.iceGatheringState !== 'complete') {
    await new Promise((resolve, reject) => {
      const finish = (error) => {
        clearTimeout(timer);
        peer.removeEventListener('icegatheringstatechange', changed);
        peer.removeEventListener('signalingstatechange', changed);
        error ? reject(error) : resolve();
      };
      const changed = () => {
        if (peer.signalingState === 'closed') finish(new Error('Pairing was closed.'));
        else if (peer.iceGatheringState === 'complete') finish();
      };
      const timer = setTimeout(
        () => finish(new Error('Local network discovery timed out. Create a fresh pairing.')),
        15000,
      );
      peer.addEventListener('icegatheringstatechange', changed);
      peer.addEventListener('signalingstatechange', changed);
      changed();
    });
  }
  if (!peer.localDescription?.sdp.includes('a=candidate:'))
    throw new Error('No local network route was found. Allow local network access and pair again.');
  return JSON.stringify({ protocol, id, type, sdp: announcedSdp(peer.localDescription.sdp, address) });
}

export function readSignal(text, type, expectedId) {
  if (!text || text.length > 120000)
    throw new Error('Paste the complete ' + type + ' from the other computer.');
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('This ' + type + ' is incomplete. Copy the whole pairing code.');
  }
  if (
    raw?.protocol !== protocol ||
    raw.type !== type ||
    typeof raw.id !== 'string' ||
    raw.id.length > 100 ||
    typeof raw.sdp !== 'string' ||
    !raw.sdp.startsWith('v=0') ||
    (expectedId && raw.id !== expectedId)
  )
    throw new Error('Use the ' + type + ' from this pairing.');
  return { id: raw.id, description: { type, sdp: raw.sdp } };
}

export async function copyCode(field, note) {
  try {
    await navigator.clipboard.writeText(field.value);
    note.textContent = 'Pairing code copied.';
  } catch {
    field.focus();
    field.select();
    note.textContent = 'The code is selected. Copy it with the keyboard.';
  }
}

export function createRemote({
  container,
  getFrame,
  getMapping,
  isBlackout = () => false,
  onStatus = () => {},
  settings = defaultNetworkSettings(),
  onSettingsChange = () => {},
}) {
  const peers = new Map();
  const sources = sourcePool(getFrame);
  let defaults = validateNetworkSettings(settings);
  container.innerHTML = `<details class="lan-panel"><summary>Network projectors</summary>
    <p>On the projector computer, run Prism Stage locally and open <a href="receiver.html" target="_blank" rel="noopener">the receiver</a> at the same local address. Both computers must be on the same reachable network.</p>
    <p>Select a projector in the mapping controls above, create its offer, then exchange the two pairing codes. Repeat for each computer.</p>
    <fieldset class="lan-settings"><legend>Stream settings</legend>
    <label>Profile<select data-lan="profile"></select></label>
    <label>Maximum picture<select data-lan="resolution"><option value="720p">1280 × 720</option><option value="1080p">1920 × 1080</option><option value="2160p">3840 × 2160 · UHD</option></select></label>
    <label>Frame rate<select data-lan="fps"><option>24</option><option>30</option><option>60</option></select></label>
    <label>Max Mbps · 0 = automatic<input data-lan="bitrate" type="number" min="0" max="100" step="0.25"></label>
    <label>Presentation<select data-lan="delay"><option value="0">Immediate</option><option value="120">Clocked · 120 ms</option><option value="250">Clocked · 250 ms</option><option value="400">Clocked · 400 ms</option></select></label></fieldset>
    <p>Settings apply to the next pairing. Use a connected output’s Apply button to change its stream.</p>
    <details class="lan-address"><summary>Local network address</summary><label>This computer’s LAN IPv4 address (optional)<input data-lan="address" placeholder="Automatic" spellcheck="false"></label><p>Set the stage computer’s address if automatic discovery times out.</p></details>
    <button type="button" data-lan="pair">Pair selected output</button>
    <button type="button" data-lan="timing" disabled>Show timing mark on receivers</button>
    <div data-lan="sessions"></div><div data-lan="notice" role="status"></div></details>`;
  const button = container.querySelector('[data-lan="pair"]');
  const sessions = container.querySelector('[data-lan="sessions"]');
  const notice = container.querySelector('[data-lan="notice"]');
  if (
    !window.isSecureContext ||
    !window.RTCPeerConnection ||
    !HTMLCanvasElement.prototype.captureStream
  ) {
    button.disabled = true;
    notice.textContent = 'Use a WebRTC-capable browser at localhost or HTTPS for network projectors.';
  }
  let nextPulse = 0,
    previousBlackout = false;

  const field = (name) => container.querySelector('[data-lan="' + name + '"]');
  const edit = ['resolution', 'fps', 'bitrate', 'delay'];
  field('profile').replaceChildren(
    ...PROFILES.map(([name], i) => new Option(name, i)),
    new Option('Custom', 'custom'),
  );
  function syncForm() {
    for (const key of edit) field(key).value = defaults[key];
    const i = PROFILES.findIndex(
      ([, r, f, b]) => r === defaults.resolution && f === defaults.fps && b === defaults.bitrate,
    );
    field('profile').value = i < 0 ? 'custom' : String(i);
  }
  function commit(value) {
    try {
      defaults = validateNetworkSettings(value);
      onSettingsChange({ ...defaults });
    } catch (error) {
      notice.textContent = error.message;
    }
    syncForm();
  }
  for (const key of edit)
    field(key).onchange = () =>
      commit({
        ...defaults,
        [key]:
          key === 'resolution'
            ? field(key).value
            : field(key).value === ''
              ? NaN
              : Number(field(key).value),
      });
  field('profile').onchange = () => {
    const entry = PROFILES[field('profile').value];
    if (entry)
      commit({ resolution: entry[1], fps: entry[2], bitrate: entry[3], delay: defaults.delay });
  };
  syncForm();
  function clockedPeers() {
    return [...peers.values()].filter(
      (r) =>
        r.channel.readyState === 'open' &&
        r.lastReport &&
        performance.now() - r.lastReport < 4500 &&
        r.report?.rtt !== null,
    );
  }
  field('timing').onclick = () => {
    const target = performance.now() + 1600,
      ready = clockedPeers();
    for (const r of ready) r.channel.send(JSON.stringify({ type: 'timing-mark', target }));
    notice.textContent =
      'Scheduled a one-second timing mark on ' +
      ready.length +
      ' clocked receiver' +
      (ready.length === 1 ? '' : 's') +
      '.';
  };
  function end(record, message) {
    if (peers.get(record.index) !== record) return;
    peers.delete(record.index);
    clearTimeout(record.connectTimer);
    if (record.channel.readyState === 'open') {
      try {
        record.channel.send('{"type":"end"}');
      } catch {}
    }
    record.peer.onconnectionstatechange = null;
    record.channel.onclose = null;
    record.peer.close();
    record.element.remove();
    sources.release(record.source);
    field('timing').disabled = !clockedPeers().length;
    if (message) notice.textContent = message;
  }
  function publishSettings(record) {
    if (record.channel.readyState === 'open')
      record.channel.send(JSON.stringify({ type: 'stream-settings', ...record.settings }));
  }
  async function reconfigure(record, next) {
    const old = record.source,
      candidate = sources.acquire(next);
    let replaced = false;
    try {
      if (old !== candidate) {
        await record.sender.replaceTrack(candidate.track);
        replaced = true;
      }
      await configureSender(record.sender, next);
    } catch (error) {
      try {
        if (replaced && peers.get(record.index) === record) await record.sender.replaceTrack(old.track);
      } catch {
        end(record, 'The browser could not restore this receiver. Pair it again.');
        throw new Error('Could not restore this receiver. Pair it again.');
      } finally {
        sources.release(candidate);
      }
      throw error;
    }
    if (peers.get(record.index) !== record) {
      sources.release(candidate);
      return;
    }
    record.source = candidate;
    record.settings = { ...next };
    sources.release(old);
    record.profile.textContent = describeSettings(next);
    publishSettings(record);
  }
  function pulse(record, map, black) {
    if (record.channel.readyState !== 'open') return;
    const config = map.outputs[record.index];
    if (!config) {
      end(record, label(record.index) + ' was removed from the layout.');
      return;
    }
    // A congested channel loses its heartbeat; the receiver fails to black.
    if (record.channel.bufferedAmount > 32768) return;
    const route = JSON.stringify({
      type: 'route',
      output: config,
      grid: map.grid,
      index: record.index,
    });
    try {
      if (route !== record.previousRoute) {
        record.channel.send(route);
        record.previousRoute = route;
      }
      record.channel.send(JSON.stringify({ type: 'pulse', black }));
    } catch {
      end(record, label(record.index) + ' disconnected.');
    }
  }
  function renderFrame() {
    if (!peers.size) return;
    const now = performance.now(),
      black = Boolean(isBlackout());
    sources.tick(now);
    if (now >= nextPulse || black !== previousBlackout) {
      nextPulse = now + 350;
      previousBlackout = black;
      const map = getMapping();
      field('timing').disabled = !clockedPeers().length;
      for (const record of peers.values()) {
        if (record.lastReport && now - record.lastReport > 4500)
          record.diagnostics.textContent = 'Receiver diagnostics are stale.';
        if (!map.outputs[record.index])
          end(record, label(record.index) + ' was removed from the layout.');
        else pulse(record, map, black);
      }
    }
  }
  async function start() {
    const map = getMapping(),
      index = map.selected;
    if (peers.has(index)) {
      peers.get(index).element.scrollIntoView({ block: 'nearest' });
      notice.textContent = label(index) + ' already has a pairing. Disconnect it to create another.';
      return;
    }
    let record, peer, source;
    try {
      const id = studioId();
      peer = new RTCPeerConnection({ iceServers: [] });
      const channel = peer.createDataChannel('prism-mapping');
      const chosen = { ...defaults };
      source = sources.acquire(chosen);
      const sender = peer.addTrack(source.track, source.stream);
      const element = document.createElement('article');
      element.className = 'lan-session';
      element.innerHTML = `<div class="lan-heading"><strong></strong><button data-lan="end" type="button">Disconnect</button></div>
        <div class="lan-pairing"><label>Offer for receiver<textarea data-lan="offer" readonly spellcheck="false" rows="2"></textarea></label>
        <button data-lan="copy" type="button" disabled>Copy offer</button>
        <label>Answer from receiver<textarea data-lan="answer" spellcheck="false" rows="2" placeholder="Paste the receiver’s answer"></textarea></label>
        <button data-lan="connect" type="button" disabled>Connect receiver</button></div>
        <p data-lan="state" role="status">Discovering local routes…</p>
        <p data-lan="active-profile"></p><p data-lan="diagnostics">Waiting for receiver measurements.</p>
        <button type="button" data-lan="apply" disabled>Apply settings to this output</button>`;
      const find = (name) => element.querySelector('[data-lan="' + name + '"]');
      const status = find('state'),
        offer = find('offer'),
        connect = find('connect');
      element.querySelector('strong').textContent = label(index);
      record = {
        index,
        id,
        peer,
        channel,
        sender,
        source,
        settings: chosen,
        profile: find('active-profile'),
        diagnostics: find('diagnostics'),
        element,
        previousRoute: '',
        connectTimer: 0,
      };
      record.profile.textContent = describeSettings(chosen);
      peers.set(index, record);
      sessions.append(element);
      notice.textContent = '';
      find('end').onclick = () => end(record, label(index) + ' disconnected.');
      find('apply').onclick = async () => {
        find('apply').disabled = true;
        try {
          await reconfigure(record, { ...defaults });
          status.textContent = 'Applied stream settings.';
        } catch (error) {
          status.textContent = 'Previous stream settings retained. ' + error.message;
        } finally {
          find('apply').disabled = false;
        }
      };
      find('copy').onclick = () => copyCode(offer, status);
      connect.onclick = async () => {
        try {
          const answer = readSignal(find('answer').value, 'answer', id);
          connect.disabled = true;
          await peer.setRemoteDescription(answer.description);
          await configureSender(sender, record.settings);
          status.textContent = 'Connecting to the receiver…';
          record.connectTimer = setTimeout(() => {
            if (channel.readyState !== 'open')
              end(
                record,
                'Pairing timed out. Check local network access on both computers and create a fresh offer.',
              );
          }, 25000);
        } catch (error) {
          if (peer.remoteDescription?.type === 'answer') {
            end(
              record,
              'Could not start the requested stream. Choose a supported profile and pair again. ' +
                error.message,
            );
            return;
          }
          connect.disabled = false;
          status.textContent = error.message;
        }
      };
      channel.onopen = () => {
        clearTimeout(record.connectTimer);
        element.querySelector('.lan-pairing').hidden = true;
        status.textContent = 'Connected · sending master and calibration';
        find('apply').disabled = false;
        publishSettings(record);
        onStatus(label(index) + ' network receiver connected.');
        pulse(record, getMapping(), Boolean(isBlackout()));
      };
      channel.onmessage = (event) => {
        if (typeof event.data !== 'string' || event.data.length > 1000) return;
        let msg;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }
        if (msg?.type === 'clock-probe' && Number.isFinite(msg.t0)) {
          const t1 = performance.now();
          channel.send(JSON.stringify({ type: 'clock-reply', t0: msg.t0, t1, t2: performance.now() }));
        } else if (msg?.type === 'receiver-report') {
          const report = receiverReport(msg);
          if (!report) return;
          record.lastReport = performance.now();
          record.report = report;
          record.diagnostics.textContent = describeReport(report);
          record.diagnostics.dataset.mode = report.mode;
        }
      };
      channel.onclose = () => end(record, label(index) + ' network receiver disconnected.');
      peer.onconnectionstatechange = () => {
        if (peer.connectionState === 'failed' || peer.connectionState === 'closed')
          end(record, label(index) + ' lost its connection. Create a fresh pairing.');
      };
      offer.value = await localSignal(
        peer,
        'offer',
        id,
        container.querySelector('[data-lan=address]').value,
      );
      if (peers.get(index) !== record) return;
      connect.disabled = false;
      find('copy').disabled = false;
      status.textContent = 'Send this offer to the projector computer.';
    } catch (error) {
      if (record && peers.get(index) === record) end(record);
      else if (!record) {
        peer?.close();
        sources.release(source);
      }
      notice.textContent = error.message;
    }
  }
  button.addEventListener('click', start);
  return {
    renderFrame,
    serialize: () => ({ ...defaults }),
    restore(value) {
      defaults = validateNetworkSettings(value);
      syncForm();
      return { ...defaults };
    },
    getConnectedCount() {
      return [...peers.values()].filter(
        ({ peer, channel }) => peer.connectionState === 'connected' && channel.readyState === 'open',
      ).length;
    },
    dispose() {
      for (const record of [...peers.values()]) end(record);
      button.removeEventListener('click', start);
      container.replaceChildren();
    },
  };
}
