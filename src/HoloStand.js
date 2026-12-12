class HoloStand {
  constructor() {
    this.app = null;
    this.env = null;
    this.rootElement = null;
    this.stand = null;
    this.stageGroup = null;
    this.hudElement = null;
    this.hudBtns = {};
    this.turntableEnabled = false;
    this.bloomEnabled = false;
    this.destroyed = false;
    this.cleanupFns = [];
    this.lastAnimTime = 0;
  }

  static mountInto(appOrThree, parentGroup, options = {}) {
    return HoloProjectorStand.mountInto(appOrThree, parentGroup, options);
  }

  async run(env) {
    if (this.rootElement) this.destroy();
    this.destroyed = false;
    this.cleanupFns = [];
    this.env = env;

    if (!env || !env.container) {
      throw new Error('[HoloStand] run() requires an environment object with a valid container.');
    }

    const parentElement = env.container;
    if (parentElement === document.body) {
      document.documentElement.style.height = '100%';
      document.documentElement.style.width = '100%';
      document.documentElement.style.margin = '0';
      document.body.style.height = '100%';
      document.body.style.width = '100%';
      document.body.style.margin = '0';
    }

    Object.assign(parentElement.style, {
      position: 'relative', width: '100%', height: '100%',
      margin: '0', padding: '0', overflow: 'hidden', background: '#050811'
    });

    const canvasId = 'holostand-canvas-' + Math.random().toString(36).slice(2);
    const canvasContainer = makeElement('div', {
      id: canvasId,
      style: {
        position: 'absolute', inset: '0', overflow: 'hidden',
        background: 'radial-gradient(circle at 50% 42%, #0e1628 0%, #050811 78%)'
      }
    });
    parentElement.appendChild(canvasContainer);
    this.rootElement = canvasContainer;

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver((entries) => {
        for (const entry of entries) {
          if (!this.destroyed) this.onResize(entry.contentRect.width, entry.contentRect.height);
        }
      });
      ro.observe(parentElement);
      this.cleanupFns.push(() => ro.disconnect());
    }

    this.app = new ThreeJSLoader(canvasId, {
      cameraPos: { x: 1.05, y: 0.95, z: 2.85 },
      enableControls: true,
      useRaycaster: true,
      lighting: true,
      environment: false
    });

    await this.app.init(canvasContainer);
    if (this.destroyed) return this;

    const THREE = this.app.THREE;
    this.app.scene.background = new THREE.Color(0x050811);
    if (this.app.controls) {
      this.app.controls.target.set(0, 0.16, 0);
      this.app.controls.update();
    }

    const rim = new THREE.DirectionalLight(0x88ccff, 0.78);
    rim.position.set(-2.5, 2.8, -3.0);
    this.app.scene.add(rim);

    this._buildStage();

    this.stand = HoloProjectorStand.mountInto(this.app, this.app.scene, {
      position: [0, -0.96, 0],
      scale: 1.0,
      enabled: true,
      floorStandHeight: 0.36,
      exhibit: 'dna',
      interactive: true,
      env: this.env,
      onStateChange: () => this._syncHUD()
    });

    this._buildHUD(canvasContainer);

    this.lastAnimTime = performance.now();
    this.app.onUpdateCallback = () => {
      const now = performance.now();
      const dtSec = Math.min(0.1, (now - this.lastAnimTime) / 1000);
      this.lastAnimTime = now;
      if (this.turntableEnabled && this.stand?.rootGroup) {
        this.stand.rootGroup.rotation.y += dtSec * 0.32;
      }
      if (this.stand) this.stand.update(dtSec);
    };

    window.holoStandApp = this;
    return this;
  }

  _buildStage() {
    const THREE = this.app.THREE;
    const stage = new THREE.Group();
    stage.position.set(0, -0.98, 0);

    const disc = new THREE.Mesh(
      new THREE.CylinderGeometry(0.68, 0.75, 0.04, 64),
      new THREE.MeshStandardMaterial({ color: 0x0e141f, metalness: 0.78, roughness: 0.28 })
    );
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.685, 0.009, 16, 64),
      new THREE.MeshStandardMaterial({ color: 0xd9a441, metalness: 0.88, roughness: 0.22 })
    );
    ring.rotation.x = Math.PI * 0.5;
    ring.position.y = 0.018;
    stage.add(disc, ring);

    this.app.scene.add(stage);
    this.stageGroup = stage;
  }

  _buildHUD(parentContainer) {
    const mkBtn = (label, fn) => {
      const b = makeElement('button', {
        style: {
          padding: '6px 10px', background: '#1e293b', color: '#e2e8f0',
          border: '1px solid rgba(255,255,255,0.14)', borderRadius: '6px',
          cursor: 'pointer', fontWeight: '700', fontSize: '11.5px', whiteSpace: 'nowrap'
        }
      }, label);
      b.onclick = fn;
      return b;
    };

    const btnTree = mkBtn('🎄 Christmas Tree', () => this.stand?.setExhibit('tree'));
    const btnDna = mkBtn('🧬 DNA Helix', () => this.stand?.setExhibit('dna'));
    const btnPumpkin = mkBtn('🎃 Jack-o\'-Lantern', () => this.stand?.setExhibit('pumpkin'));
    const btnPower = mkBtn('⚡ Power ON', () => this.stand?.toggle());
    const btnFx = mkBtn('✨ Trigger FX', () => this.stand?.triggerEffect());
    const btnSpin = mkBtn('💿 Spin', () => {
      this.turntableEnabled = !this.turntableEnabled;
      this._syncHUD();
    });
    const btnBloom = mkBtn('🌟 Bloom', () => this.toggleBloom());
    const btnStandUi = mkBtn('🔮 Stand', () => this.stand?.openControlsDialog(this.env));
    const btnExUi = mkBtn('⚙ Exhibit Settings', () => this.stand?.openActiveControls(this.env));
    btnExUi.style.background = '#3b2810';
    btnExUi.style.color = '#fde68a';

    const hud = makeElement('div', {
      style: {
        position: 'absolute', bottom: '16px', left: '50%', transform: 'translateX(-50%)',
        zIndex: '100', display: 'flex', gap: '6px', flexWrap: 'wrap', justifyContent: 'center',
        background: 'rgba(10, 14, 24, 0.88)', backdropFilter: 'blur(8px)',
        border: '1px solid rgba(255,255,255,0.16)', borderRadius: '12px', padding: '8px 12px',
        boxShadow: '0 8px 28px rgba(0,0,0,0.6)', maxWidth: '95%'
      }
    }, [btnTree, btnDna, btnPumpkin, btnPower, btnFx, btnSpin, btnBloom, btnStandUi, btnExUi]);

    parentContainer.appendChild(hud);
    this.hudElement = hud;
    this.hudBtns = { btnTree, btnDna, btnPumpkin, btnPower, btnFx, btnSpin, btnBloom };
    this._syncHUD();
  }

  _syncHUD() {
    const b = this.hudBtns;
    const ex = this.stand?.exhibitType;
    const mark = (btn, on, bg = '#3730a3') => {
      if (!btn) return;
      btn.style.background = on ? bg : '#1e293b';
      btn.style.borderColor = on ? 'rgba(255,255,255,0.45)' : 'rgba(255,255,255,0.14)';
    };
    mark(b.btnTree, ex === 'tree', '#065f46');
    mark(b.btnDna, ex === 'dna', '#4c1d95');
    mark(b.btnPumpkin, ex === 'pumpkin', '#7c2d12');
    if (b.btnPower && this.stand) {
      b.btnPower.textContent = this.stand.enabled ? '⚡ Power ON' : '⚫ Power OFF';
      mark(b.btnPower, this.stand.enabled, '#065f46');
    }
    if (b.btnSpin) {
      b.btnSpin.textContent = this.turntableEnabled ? '💿 Spin ON' : '💿 Spin';
      mark(b.btnSpin, this.turntableEnabled, '#78350f');
    }
    if (b.btnBloom) {
      b.btnBloom.textContent = this.bloomEnabled ? '🌟 Bloom ON' : '🌟 Bloom';
      mark(b.btnBloom, this.bloomEnabled, '#5b21b6');
    }
  }

  async toggleBloom() {
    this.bloomEnabled = !this.bloomEnabled;
    if (this.bloomEnabled && !this.app?.composer && this.app?.setupBloom) {
      await this.app.setupBloom({ strength: 0.55, radius: 0.45, threshold: 0.85 });
    }
    this.app?.setBloom?.(this.bloomEnabled);
    this._syncHUD();
    return this.bloomEnabled;
  }

  onResize(width, height) {
    if (this.app && typeof this.app.resize === 'function') this.app.resize(width, height);
    if (this.app?.composer && width > 0 && height > 0) this.app.composer.setSize(width, height);
  }

  destroy() {
    this.destroyed = true;
    if (this.stand) {
      this.stand.dispose();
      this.stand = null;
    }
    if (this.stageGroup) {
      if (this.stageGroup.parent) this.stageGroup.parent.remove(this.stageGroup);
      this.stageGroup.traverse((c) => { c.geometry?.dispose?.(); c.material?.dispose?.(); });
      this.stageGroup = null;
    }
    if (this.hudElement && this.hudElement.parentElement) {
      this.hudElement.parentElement.removeChild(this.hudElement);
    }
    this.hudElement = null;
    for (const fn of this.cleanupFns.splice(0)) {
      try { fn(); } catch (e) {}
    }
    if (this.app && typeof this.app.destroy === 'function') {
      try { this.app.destroy(); } catch (e) {}
    }
    if (this.rootElement && this.rootElement.parentElement) {
      this.rootElement.parentElement.removeChild(this.rootElement);
    }
    this.rootElement = null;
    this.app = null;
    if (window.holoStandApp === this) window.holoStandApp = null;
  }
}

globalThis.HoloStand = HoloStand;
if (typeof module !== 'undefined' && module.exports) module.exports = HoloStand;