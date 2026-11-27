// Live stage panel for the text and lyrics overlay: type a line and show it,
// or paste lyrics and step through them line by line.
const LINES_KEY = 'prism-stage.text-lines.v1';

export function mountTextOverlay(host, { fx, notify }) {
  const box = document.createElement('details');
  box.className = 'capture-settings text-overlay';
  box.innerHTML = `<summary>Text and lyrics</summary><div class="to-body">
<label class="to-line">Line to show<input type="text" maxlength="400" data-t="line" placeholder="Type, then press Enter to show"></label>
<div class="to-buttons"><button type="button" class="secondary" data-t="show" id="text-show">Show</button><button type="button" class="secondary" data-t="prev" id="text-prev">◀ Line</button><button type="button" class="secondary" data-t="next" id="text-next">Line ▶</button><button type="button" class="secondary" data-t="clear" id="text-clear">Hide</button><span class="to-status" data-t="status" role="status"></span></div>
<label class="to-lyrics">Lyrics or line list (one line per row)<textarea rows="5" data-t="lyrics" spellcheck="false"></textarea></label>
<ol class="to-list" data-t="list"></ol>
<p class="to-hint">Style, size and position are under Settings › Text and lyrics overlay.</p></div>`;
  host.append(box);
  const q = (k) => box.querySelector('[data-t="' + k + '"]');
  let lines = [],
    index = -1;
  try {
    const saved = localStorage.getItem(LINES_KEY);
    if (saved) q('lyrics').value = saved.slice(0, 20000);
  } catch {
    /* optional */
  }
  function parse() {
    lines = q('lyrics')
      .value.split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(0, 1000);
    if (index >= lines.length) index = lines.length - 1;
    renderList();
  }
  function renderList() {
    const list = q('list');
    list.replaceChildren(
      ...lines.map((l, i) => {
        const li = document.createElement('li');
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = l;
        b.className = i === index && fx.text ? 'on' : '';
        b.onclick = () => showLine(i);
        li.append(b);
        return li;
      }),
    );
  }
  function sync() {
    q('status').textContent = fx.text ? 'On screen' + (index >= 0 ? ' · line ' + (index + 1) + ' of ' + lines.length : '') : 'Hidden';
    renderList();
  }
  function showLine(i) {
    if (!lines.length) return notify('Add lines to the lyrics box first.');
    index = Math.max(0, Math.min(lines.length - 1, i));
    fx.setText(lines[index]);
    sync();
  }
  q('lyrics').addEventListener('input', () => {
    parse();
    try {
      localStorage.setItem(LINES_KEY, q('lyrics').value);
    } catch {
      /* optional */
    }
  });
  const showTyped = () => {
    const t = q('line').value.trim();
    if (!t) return;
    index = -1;
    fx.setText(t);
    sync();
  };
  q('line').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      showTyped();
    }
  });
  q('show').onclick = showTyped;
  q('next').onclick = () => showLine(index + 1);
  q('prev').onclick = () => showLine(index - 1);
  q('clear').onclick = () => {
    fx.setText('');
    sync();
  };
  parse();
  sync();
  return {
    next: () => showLine(index + 1),
    prev: () => showLine(index - 1),
    clear: () => {
      fx.setText('');
      sync();
    },
  };
}
