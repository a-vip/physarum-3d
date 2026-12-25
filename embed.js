/**
 * <physarum-3d> Web Component — Drop-in Embed Script (supports mode="3d" or mode="2d")
 */
(function () {
  if (customElements.get('physarum-3d')) return;

  const DEFAULT_BASE = 'https://a-vip.github.io/physarum-3d/';
  const scriptSrc = document.currentScript ? document.currentScript.src : '';
  const detectedBase = scriptSrc
    ? scriptSrc.replace(/embed\.js(\?.*)?$/, '')
    : DEFAULT_BASE;

  class Physarum3DElement extends HTMLElement {
    static get observedAttributes() {
      return ['mode', 'preset', 'controls', 'autorotate', 'theme', 'agents', 'res', 'transparent', 'src'];
    }

    constructor() {
      super();
      this.attachShadow({ mode: 'open' });
      this._iframe = document.createElement('iframe');
      this._iframe.setAttribute('title', 'Physarum Simulation');
      this._iframe.setAttribute('allow', 'fullscreen');
      this._iframe.setAttribute('loading', 'lazy');
      Object.assign(this._iframe.style, {
        width: '100%',
        height: '100%',
        border: '0',
        display: 'block',
        background: 'transparent',
      });
      this.shadowRoot.appendChild(this._iframe);
    }

    connectedCallback() {
      if (!this.style.display) this.style.display = 'block';
      if (!this.style.minHeight) this.style.minHeight = '260px';
      this._updateSrc();
    }

    attributeChangedCallback() {
      if (this.isConnected) this._updateSrc();
    }

    _updateSrc() {
      const base = this.getAttribute('src') || detectedBase || DEFAULT_BASE;
      const mode = this.getAttribute('mode') === '2d' ? '2d' : '3d';
      const q = new URLSearchParams({ embed: '1', mode });
      const preset = this.getAttribute('preset');
      const controls = this.getAttribute('controls') ?? 'minimal';
      const autorotate = this.getAttribute('autorotate') ?? '1';
      const theme = this.getAttribute('theme');
      const agents = this.getAttribute('agents');
      const res = this.getAttribute('res');
      const transparent = this.getAttribute('transparent');

      if (mode === '3d') {
        if (preset) q.set('preset', preset);
        q.set('autorotate', autorotate);
      }
      q.set('controls', controls);
      if (theme !== null) q.set('theme', theme);
      if (agents) q.set('agents', agents);
      if (res) q.set('res', res);
      if (transparent === 'true' || transparent === '1') q.set('bg', 'transparent');

      this._iframe.src = `${base}?${q.toString()}`;
    }

    _send(payload) {
      if (this._iframe.contentWindow) {
        this._iframe.contentWindow.postMessage(payload, '*');
      }
    }

    play() { this._send({ type: 'play' }); }
    pause() { this._send({ type: 'pause' }); }
    step() { this._send({ type: 'step' }); }
    reset() { this._send({ type: 'reset' }); }
    setMode(mode) { this._send({ type: 'setMode', mode }); }
    setPreset(preset) { this._send({ type: 'setPreset', preset }); }
    setParam(key, value) { this._send({ type: 'setParam', key, value }); }
    addFood(x = 0.5, y = 0.5, z = 0.5, r = 0.045) { this._send({ type: 'addFood', x, y, z, r }); }
    clearFood() { this._send({ type: 'clearFood' }); }
  }

  customElements.define('physarum-3d', Physarum3DElement);
})();
