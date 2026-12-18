import css from './panel.css';

const labels = { dig: '穴掘り', bury: '穴埋め', move: '移動', wait: '待機' };
const results = { gameOver: 'ゲーム終了', target: '目標達成', frames: '計測終了', stopped: '停止' };
const arrows = ['↑', '←', '↓', '→'];
const strategies = { hunt: '先回り', center: '中央寄り', wait: '定位置で待機' };

export function panel(controls, strategy, recordSpeed) {
  const style = document.createElement('style');
  style.textContent = css;
  document.head.append(style);
  const el = document.createElement('aside');
  el.id = 'pilot';
  el.setAttribute('aria-label', 'AIプレイ');
  el.innerHTML = `
    <header>平安京エイリアン <b>AI</b></header>
    <div class="mode">${strategies[strategy]}　/　<span id="recording">1人用</span></div>
    <section>
      <div class="line"><span>得点</span><span id="gain"></span></div>
      <strong id="score"></strong>
      <div class="line"><b id="stage"></b><span id="time"></span></div>
      <div class="bar"><div></div></div>
      <div class="line"><span id="remaining"></span><span id="lives"></span></div>
    </section>
    <section>
      <div class="line"><span id="action"></span><div class="steps" title="操作中の穴の深さ" aria-hidden="true"></div></div>
      <div class="line"><span>倒した敵</span><b id="kills"></b></div>
    </section>
    <div role="group" aria-label="再生速度" class="speeds">
      <button data-rate="1">等速</button><button data-rate="4">4倍</button><button data-rate="max">最速</button>
    </div>
    <button id="pause">一時停止</button>
    <small>スペースで一時停止・再開</small>
    <button id="finish">終了</button>`;
  document.querySelector('.page-shell').append(el);
  const get = name => el.querySelector(name);
  if (recordSpeed) {
    const indicator = get('#recording');
    indicator.textContent = '録画中';
    indicator.title = `動画は${recordSpeed}倍速で再生されます。`;
    indicator.className = 'active';
  }
  const speeds = [...el.querySelectorAll('[data-rate]')];
  const pause = get('#pause');
  const toggle = () => {
    if (pause.disabled) return;
    controls.paused = !controls.paused;
    pause.textContent = controls.paused ? '再開' : '一時停止';
  };
  function changeSpeed(rate) {
    controls.speed = rate;
    for (const button of speeds) button.setAttribute('aria-pressed', String(button.dataset.rate === rate));
  }
  changeSpeed(String(controls.speed));
  for (const button of speeds) {
    button.onclick = event => {
      changeSpeed(button.dataset.rate);
      if (event.detail) button.blur();
    };
  }
  pause.onclick = toggle;
  get('#finish').onclick = () => { controls.stop = true; };
  window.addEventListener('keydown', e => {
    if (e.code !== 'Space' || e.target instanceof HTMLButtonElement) return;
    e.preventDefault();
    if (!e.repeat) toggle();
  });
  const steps = Array.from({ length: 5 }, () => get('.steps').appendChild(document.createElement('i')));
  const set = (id, value) => {
    const node = get('#' + id);
    if (node.textContent !== value) node.textContent = value;
  };
  return {
    update(s, { kills, lastAction, lastScore, reason }) {
      set('score', s.score.toLocaleString('ja-JP'));
      set('gain', lastScore ? '直前 +' + lastScore : '');
      set('stage', '第' + s.stage + '面');
      const elapsed = Math.floor(s.time / 60);
      set('time', s.swarm ? '増殖中' : Math.floor(elapsed / 60) + '分' + String(elapsed % 60).padStart(2, '0') + '秒');
      get('.bar div').style.width = Math.min(100, 100 * s.time / 10800) + '%';
      set('remaining', '敵 ' + s.enemies.length + '匹');
      set('lives', '残機 ' + s.lives);
      set('kills', kills.toLocaleString('ja-JP') + '匹');
      const action = lastAction ? labels[lastAction.op] + ' ' + arrows[lastAction.dir] : '待機';
      set('action', results[reason] || (controls.paused ? '一時停止中' : action));
      const hole = lastAction && lastAction.op !== 'move'
        ? s.holes.find(h => h.cell === lastAction.cell) : null;
      steps.forEach((step, index) => step.classList.toggle('active', index < (hole?.size ?? 0)));
      if (reason) {
        if (recordSpeed) {
          set('recording', '録画終了');
          get('#recording').classList.remove('active');
        }
        get('small').textContent = '「終了」で画面を閉じます。';
        for (const button of [...speeds, pause]) button.disabled = true;
        pause.textContent = results[reason];
      }
    },
  };
}
