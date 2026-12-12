class HoloProjectorStand {
  static get EXHIBIT_ORDER() {
    return ['tree', 'dna', 'pumpkin'];
  }

  static get EXHIBIT_META() {
    return {
      tree: { id: 'tree', label: '🎄 Christmas Tree', short: '🎄 Tree', color: 0x10e888 },
      dna: { id: 'dna', label: '🧬 DNA Double Helix', short: '🧬 DNA', color: 0xc056d8 },
      pumpkin: { id: 'pumpkin', label: '🎃 Jack-o\'-Lantern', short: '🎃 Pumpkin', color: 0xff7722 }
    };
  }

  constructor(appOrThree, options = {}) {
    const isLoader = Boolean(appOrThree && appOrThree.THREE);
    this.app = isLoader ? appOrThree : null;
    this.THREE = isLoader
      ? appOrThree.THREE
      : (appOrThree && appOrThree.Vector3 ? appOrThree : globalThis.THREE);

    if (!this.THREE) {
      throw new Error('[HoloProjectorStand] Requires a ThreeJSLoader instance or THREE namespace.');
    }

    this.options = {
      position: [0, 0, 0],
      rotationY: 0,
      scale: 1.0,
      enabled: true,
      floorStandHeight: 0.36,
      exhibit: 'tree', // 'tree' | 'dna' | 'pumpkin' | 'none'
      autoLoadExhibit: true,
      interactive: true,
      domElement: this.app?.renderer?.domElement || null,
      camera: this.app?.camera || null,
      renderer: this.app?.renderer || null,
      env: null,
      onStateChange: null,
      ...options
    };

    this.params = {
      exhibit: this.options.exhibit || 'tree',
      floorStandHeight: Math.max(0, Number(this.options.floorStandHeight) || 0),
      standScale: Number(this.options.scale) || 1.0,
      exhibitScale: 1.0,
      autoCycleExhibits: false,
      autoCycleSec: 22.0,
      beamOpacity: 0.24,
      ...(options.params || {})
    };

    this.enabled = Boolean(this.options.enabled);
    this.exhibitType = this.params.exhibit;
    this.emergeProgress = 0.0;
    this._booting = false;
    this._bootElapsed = 0.0;
    this._cycleTimer = this.params.autoCycleSec;
    this._loadingExhibit = null;

    this.rootGroup = null;
    this.projectorGroup = null;
    this.exhibitPivot = null;
    this.beamCone = null;
    this.beamMat = null;
    this.irisCoreMat = null;
    this.tubeGlowMats = [];
    this._baseButtons = [];
    this._powerBtnLedMat = null;
    this._exhibitBtnLedMat = null;
    this._hoveredBaseBtn = null;
    this._analogAudioCtx = null;

    this.exhibits = { tree: null, dna: null, pumpkin: null };
    this._activeExhibit = null;
    this._fxTick = 0;
    this._controlsTick = 0;

    this.standDialog = null;
    this._uiBindings = [];
    this._cleanupClick = null;
    this._tmpCol = new this.THREE.Color();

    this._build();
    this._applyTransform(this.options.position, this.options.rotationY, this.params.standScale);
    if (this.options.interactive) {
      this._installPointerTrigger();
    }
    if (this.enabled) {
      this._booting = true;
      this._bootElapsed = 0.0;
    }
    if (this.options.autoLoadExhibit && this.exhibitType && this.exhibitType !== 'none') {
      this.setExhibit(this.exhibitType).catch((e) => {
        console.warn('[HoloProjectorStand] Initial exhibit load:', e?.message || e);
      });
    }
  }

  static mountInto(appOrThree, parentGroup, options = {}) {
    const instance = new HoloProjectorStand(appOrThree, options);
    const targetParent = parentGroup || (appOrThree?.scene ? appOrThree.scene : null);
    if (targetParent && instance.rootGroup) {
      targetParent.add(instance.rootGroup);
      instance.rootGroup.updateMatrixWorld(true);
    }
    return instance;
  }

  getObject3D() {
    return this.rootGroup;
  }

  getActiveExhibit() {
    return this._activeExhibit || null;
  }

  setPosition(x, y, z) {
    if (!this.rootGroup) return;
    if (Array.isArray(x)) this.rootGroup.position.set(x[0] || 0, x[1] || 0, x[2] || 0);
    else if (x && typeof x === 'object') this.rootGroup.position.set(x.x || 0, x.y || 0, x.z || 0);
    else this.rootGroup.position.set(x || 0, y || 0, z || 0);
    this.rootGroup.updateMatrixWorld(true);
  }

  _applyTransform(pos, rotY, scale) {
    if (!this.rootGroup) return;
    this.setPosition(pos || [0, 0, 0]);
    this.rootGroup.rotation.y = Number(rotY) || 0;
    this.rootGroup.scale.setScalar(Number(scale) || 1.0);
    this.rootGroup.updateMatrixWorld(true);
  }

  _notifyState() {
    this._syncStandUI();
    if (typeof this.options.onStateChange === 'function') {
      try { this.options.onStateChange(this); } catch (e) {}
    }
  }

  captureControlState() {
    return {
      enabled: Boolean(this.enabled),
      exhibitType: this.exhibitType,
      fxTick: this._fxTick,
      controlsTick: this._controlsTick
    };
  }

  didControlConsumeClick(prev) {
    if (!prev) return false;
    return (
      Boolean(this.enabled) !== Boolean(prev.enabled) ||
      this.exhibitType !== prev.exhibitType ||
      this._fxTick !== prev.fxTick ||
      this._controlsTick !== prev.controlsTick
    );
  }

  _build() {
    const THREE = this.THREE;
    const standH = this.params.floorStandHeight;

    this.rootGroup = new THREE.Group();
    this.rootGroup.name = 'HoloProjectorStandRoot';

    const brassMat = new THREE.MeshPhysicalMaterial({
      color: 0xd9a441, metalness: 0.88, roughness: 0.19, clearcoat: 0.45, clearcoatRoughness: 0.12
    });
    const copperMat = new THREE.MeshPhysicalMaterial({
      color: 0xc86d44, metalness: 0.85, roughness: 0.22, clearcoat: 0.35
    });
    const gunmetalMat = new THREE.MeshStandardMaterial({
      color: 0x1c2430, metalness: 0.80, roughness: 0.30
    });

    this.projectorGroup = this._buildProjectorIris(THREE, brassMat, copperMat, gunmetalMat, standH);
    this.rootGroup.add(this.projectorGroup);

    const pivot = new THREE.Group();
    pivot.name = 'HoloStandExhibitPivot';
    pivot.position.y = standH + 0.075;
    this.rootGroup.add(pivot);
    this.exhibitPivot = pivot;

    // Subtle upward volumetric projection cone from the iris
    const coneGeo = new THREE.CylinderGeometry(0.46, 0.125, 1.05, 48, 1, true);
    this.beamMat = new THREE.MeshBasicMaterial({
      color: 0x22f0c8,
      transparent: true,
      opacity: this.params.beamOpacity * 0.35,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false
    });
    this.beamCone = new THREE.Mesh(coneGeo, this.beamMat);
    this.beamCone.position.y = standH + 0.60;
    this.beamCone.renderOrder = 2;
    this.rootGroup.add(this.beamCone);
  }

  _buildProjectorIris(THREE, brassMat, copperMat, gunmetalMat, standH) {
    const proj = new THREE.Group();
    proj.name = 'SteampunkHoloProjector';

    if (standH > 0.05) {
      const colPts = [
        new THREE.Vector2(0.00, 0.00),
        new THREE.Vector2(0.42, 0.00),
        new THREE.Vector2(0.40, 0.032),
        new THREE.Vector2(0.32, 0.060),
        new THREE.Vector2(0.18, 0.095),
        new THREE.Vector2(0.145, 0.14),
        new THREE.Vector2(0.125, standH * 0.55),
        new THREE.Vector2(0.165, standH - 0.045),
        new THREE.Vector2(0.28, standH),
        new THREE.Vector2(0.00, standH)
      ];
      proj.add(new THREE.Mesh(new THREE.LatheGeometry(colPts, 64), gunmetalMat));

      const footRing = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.018, 18, 64), brassMat);
      footRing.rotation.x = Math.PI * 0.5;
      footRing.position.y = 0.042;
      const waistRing = new THREE.Mesh(new THREE.TorusGeometry(0.145, 0.015, 16, 48), copperMat);
      waistRing.rotation.x = Math.PI * 0.5;
      waistRing.position.y = standH * 0.55;
      proj.add(footRing, waistRing);

      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2 + Math.PI / 3;
        const legCurve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(Math.cos(a) * 0.34, 0.045, Math.sin(a) * 0.34),
          new THREE.Vector3(Math.cos(a) * 0.25, standH * 0.42, Math.sin(a) * 0.25),
          new THREE.Vector3(Math.cos(a) * 0.21, standH - 0.02, Math.sin(a) * 0.21)
        ]);
        proj.add(new THREE.Mesh(new THREE.TubeGeometry(legCurve, 20, 0.014, 12, false), copperMat));
      }
    }

    const irisHead = new THREE.Group();
    irisHead.position.y = standH;
    proj.add(irisHead);

    const plinthPts = [
      new THREE.Vector2(0.00, 0.00),
      new THREE.Vector2(0.32, 0.00),
      new THREE.Vector2(0.31, 0.022),
      new THREE.Vector2(0.26, 0.044),
      new THREE.Vector2(0.23, 0.068),
      new THREE.Vector2(0.17, 0.086),
      new THREE.Vector2(0.13, 0.072),
      new THREE.Vector2(0.00, 0.072)
    ];
    irisHead.add(new THREE.Mesh(new THREE.LatheGeometry(plinthPts, 64), gunmetalMat));

    const brassRim = new THREE.Mesh(new THREE.TorusGeometry(0.255, 0.017, 22, 64), brassMat);
    brassRim.rotation.x = Math.PI * 0.5;
    brassRim.position.y = 0.045;
    irisHead.add(brassRim);

    const innerCollar = new THREE.Mesh(new THREE.TorusGeometry(0.165, 0.013, 20, 64), copperMat);
    innerCollar.rotation.x = Math.PI * 0.5;
    innerCollar.position.y = 0.086;
    irisHead.add(innerCollar);

    const tubeGlassMat = new THREE.MeshPhysicalMaterial({
      color: 0xdff6ff, transparent: true, opacity: 0.34,
      roughness: 0.06, metalness: 0.05, clearcoat: 1.0, depthWrite: false
    });
    const tubeGeo = new THREE.LatheGeometry([
      new THREE.Vector2(0.014, 0.0),
      new THREE.Vector2(0.014, 0.032),
      new THREE.Vector2(0.010, 0.044),
      new THREE.Vector2(0.0, 0.048)
    ], 24);
    const tubeFilGeo = new THREE.CylinderGeometry(0.004, 0.004, 0.026, 12);
    const tubeCapGeo = new THREE.CylinderGeometry(0.016, 0.017, 0.010, 24);

    this.tubeGlowMats = [];
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(Math.cos(a) * 0.285, 0.018, Math.sin(a) * 0.285),
        new THREE.Vector3(Math.cos(a) * 0.270, 0.074, Math.sin(a) * 0.270),
        new THREE.Vector3(Math.cos(a) * 0.175, 0.098, Math.sin(a) * 0.175)
      ]);
      const pipe = new THREE.Mesh(new THREE.TubeGeometry(curve, 20, 0.010, 14, false), copperMat);
      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.016, 18, 14), brassMat);
      cap.position.set(Math.cos(a) * 0.175, 0.098, Math.sin(a) * 0.175);
      irisHead.add(pipe, cap);

      const ta = a + Math.PI / 6;
      const tx = Math.cos(ta) * 0.272;
      const tz = Math.sin(ta) * 0.272;
      const tSock = new THREE.Mesh(tubeCapGeo, brassMat);
      tSock.position.set(tx, 0.048, tz);
      const tGlass = new THREE.Mesh(tubeGeo, tubeGlassMat);
      tGlass.position.set(tx, 0.052, tz);
      const tGlowMat = new THREE.MeshStandardMaterial({
        color: 0xffffff, emissive: 0x00f2fe, emissiveIntensity: 1.5, toneMapped: false
      });
      const tFil = new THREE.Mesh(tubeFilGeo, tGlowMat);
      tFil.position.set(tx, 0.068, tz);
      irisHead.add(tSock, tGlass, tFil);
      this.tubeGlowMats.push(tGlowMat);
    }

    this.irisCoreMat = new THREE.MeshStandardMaterial({
      color: 0x00f2fe,
      emissive: 0x00e5ff,
      emissiveIntensity: 1.6,
      roughness: 0.12,
      metalness: 0.1,
      toneMapped: false
    });
    const lens = new THREE.Mesh(
      new THREE.SphereGeometry(0.132, 36, 20, 0, Math.PI * 2, 0, Math.PI * 0.45),
      this.irisCoreMat
    );
    lens.scale.y = 0.26;
    lens.position.y = 0.070;
    irisHead.add(lens);

    irisHead.add(this._buildControlConsolePod(THREE, brassMat, copperMat, gunmetalMat, 0.025));
    return proj;
  }

  _buildControlConsolePod(THREE, brassMat, copperMat, gunmetalMat, podY) {
    const pod = new THREE.Group();
    pod.position.set(0, podY, 0.305);
    pod.rotation.x = 0.44;

    const walnutMat = new THREE.MeshStandardMaterial({ color: 0x3b2314, roughness: 0.58, metalness: 0.08 });
    const housing = new THREE.Mesh(new THREE.BoxGeometry(0.295, 0.048, 0.118), walnutMat);
    const face = new THREE.Mesh(new THREE.BoxGeometry(0.270, 0.012, 0.094), gunmetalMat);
    face.position.y = 0.025;
    const brassTrim = new THREE.Mesh(new THREE.BoxGeometry(0.283, 0.010, 0.106), brassMat);
    brassTrim.position.y = 0.021;
    pod.add(housing, brassTrim, face);

    const registerBtn = (mesh, action, label) => {
      mesh.userData.holoStandAction = action;
      mesh.userData.holoStandLabel = label;
      this._baseButtons.push(mesh);
      return mesh;
    };

    // 1. Power Dome (left)
    const pwrBezel = new THREE.Mesh(new THREE.CylinderGeometry(0.027, 0.032, 0.014, 28), brassMat);
    pwrBezel.position.set(-0.092, 0.034, 0.004);
    registerBtn(pwrBezel, 'toggle', 'Power Hologram ON/OFF');
    pod.add(pwrBezel);

    const pwrMat = new THREE.MeshStandardMaterial({
      color: 0x10b981, emissive: 0xf59e0b, emissiveIntensity: 0.95, roughness: 0.18, metalness: 0.12
    });
    const pwrDome = new THREE.Mesh(new THREE.SphereGeometry(0.022, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.58), pwrMat);
    pwrDome.position.set(-0.092, 0.038, 0.004);
    pwrDome.userData.restY = 0.038;
    registerBtn(pwrDome, 'toggle', 'Power Hologram ON/OFF');
    pod.add(pwrDome);
    this._powerBtnLedMat = pwrMat;

    // 2. Cartridge Selector Jewel (center-left: cycles Tree -> DNA -> Jack-o'-Lantern)
    const exBezel = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.026, 0.013, 24), brassMat);
    exBezel.position.set(-0.026, 0.033, 0.004);
    registerBtn(exBezel, 'cycleExhibit', 'Switch Exhibit (Tree / DNA / Jack-o-Lantern)');
    pod.add(exBezel);

    const exMat = new THREE.MeshStandardMaterial({
      color: 0xd6429b, emissive: 0xc056d8, emissiveIntensity: 0.9, roughness: 0.16, metalness: 0.18
    });
    const exDome = new THREE.Mesh(new THREE.SphereGeometry(0.018, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.58), exMat);
    exDome.position.set(-0.026, 0.038, 0.004);
    exDome.userData.restY = 0.038;
    registerBtn(exDome, 'cycleExhibit', 'Switch Exhibit (Tree / DNA / Jack-o-Lantern)');
    pod.add(exDome);
    this._exhibitBtnLedMat = exMat;

    // 3. FX Trigger Button (center-right)
    const fxBezel = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.023, 0.012, 24), copperMat);
    fxBezel.position.set(0.034, 0.033, 0.004);
    registerBtn(fxBezel, 'triggerFx', 'Trigger Hologram Effect');
    pod.add(fxBezel);

    const fxDome = new THREE.Mesh(
      new THREE.SphereGeometry(0.015, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.58),
      new THREE.MeshStandardMaterial({ color: 0x22d3ee, emissive: 0x0ea5e9, emissiveIntensity: 0.75, roughness: 0.20 })
    );
    fxDome.position.set(0.034, 0.037, 0.004);
    fxDome.userData.restY = 0.037;
    registerBtn(fxDome, 'triggerFx', 'Trigger Hologram Effect');
    pod.add(fxDome);

    // 4. Studio Controls Key Plate (right)
    const uiBezel = new THREE.Mesh(new THREE.BoxGeometry(0.054, 0.012, 0.044), brassMat);
    uiBezel.position.set(0.095, 0.032, 0.004);
    registerBtn(uiBezel, 'openControls', 'Open Exhibit Settings');
    pod.add(uiBezel);

    const uiKey = new THREE.Mesh(
      new THREE.BoxGeometry(0.042, 0.010, 0.032),
      new THREE.MeshStandardMaterial({ color: 0xfde68a, emissive: 0xd97706, emissiveIntensity: 0.45, roughness: 0.25, metalness: 0.55 })
    );
    uiKey.position.set(0.095, 0.039, 0.004);
    uiKey.userData.restY = 0.039;
    registerBtn(uiKey, 'openControls', 'Open Exhibit Settings');
    pod.add(uiKey);

    return pod;
  }

  _installPointerTrigger() {
    const dom = this.options.domElement || this.app?.renderer?.domElement;
    const cam = this.options.camera || this.app?.camera;
    if (!dom || !cam || !this.THREE) return;

    const THREE = this.THREE;
    const rc = new THREE.Raycaster();
    let down = null;

    const getNDC = (e) => {
      const rect = dom.getBoundingClientRect();
      return new THREE.Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1
      );
    };

    const onMove = (e) => {
      if (!this.rootGroup || !this.rootGroup.visible || this._baseButtons.length === 0) return;
      rc.setFromCamera(getNDC(e), cam);
      const hits = rc.intersectObjects(this._baseButtons, false);
      const hitMesh = hits.length > 0 ? hits[0].object : null;
      if (hitMesh !== this._hoveredBaseBtn) {
        this._hoveredBaseBtn = hitMesh;
        dom.style.cursor = hitMesh ? 'pointer' : '';
      }
    };

    const onDown = (e) => {
      if (e.button === 0) down = { x: e.clientX, y: e.clientY };
    };

    const onUp = (e) => {
      if (e.button !== 0 || !down) return;
      const dx = e.clientX - down.x;
      const dy = e.clientY - down.y;
      down = null;
      if (dx * dx + dy * dy > 49 || !this.rootGroup || !this.rootGroup.visible) return;

      rc.setFromCamera(getNDC(e), cam);
      if (this._baseButtons.length > 0) {
        const btnHits = rc.intersectObjects(this._baseButtons, false);
        if (btnHits.length > 0) {
          const btnMesh = btnHits[0].object;
          const action = btnMesh.userData?.holoStandAction;
          if (btnMesh.userData?.restY !== undefined) {
            btnMesh.position.y = btnMesh.userData.restY - 0.008;
            setTimeout(() => {
              if (btnMesh && btnMesh.userData?.restY !== undefined) btnMesh.position.y = btnMesh.userData.restY;
            }, 170);
          }

          if (action === 'toggle') {
            this.toggle();
          } else if (action === 'cycleExhibit') {
            this.cycleExhibit();
            this._playAnalogSound(true, true);
          } else if (action === 'triggerFx') {
            if (!this.enabled) this.setEnabled(true);
            else this.triggerEffect();
            this._playAnalogSound(true, true);
          } else if (action === 'openControls') {
            this._playAnalogSound(true, true);
            this.openActiveControls(this.options.env);
          }
        }
      }
    };

    dom.addEventListener('pointermove', onMove);
    dom.addEventListener('pointerdown', onDown);
    dom.addEventListener('pointerup', onUp);
    this._cleanupClick = () => {
      dom.removeEventListener('pointermove', onMove);
      dom.removeEventListener('pointerdown', onDown);
      dom.removeEventListener('pointerup', onUp);
      if (this._hoveredBaseBtn) dom.style.cursor = '';
    };
  }

  _resolveUrl(rel) {
    if (typeof ThreeJSLoader !== 'undefined' && typeof ThreeJSLoader.resolveAppUrl === 'function') {
      return ThreeJSLoader.resolveAppUrl(rel);
    }
    return '/' + rel.replace(/^\/+/, '');
  }

  async _ensureExhibitBuilt(type) {
    if (this.exhibits[type]) return this.exhibits[type];
    const THREE = this.THREE;
    const appCtx = this.app || { THREE };
    const env = this.options.env || null;

    if (type === 'tree') {
      if (typeof globalThis.HoloChristmasTree === 'undefined') {
        await ThreeJSLoader.loadGlobal('HoloChristmasTree', this._resolveUrl('ChristmasTree/src/HoloChristmasTree.js'));
      }
      if (typeof globalThis.HoloChristmasTree !== 'undefined') {
        const tree = globalThis.HoloChristmasTree.mountInto(appCtx, this.exhibitPivot, {
          position: [0, -0.075, 0],
          scale: 1.0,
          enabled: this.enabled,
          projectorVisible: false,
          floorStandHeight: 0,
          interactive: Boolean(this.options.interactive),
          domElement: this.options.domElement || this.app?.renderer?.domElement || null,
          camera: this.options.camera || this.app?.camera || null,
          renderer: this.options.renderer || this.app?.renderer || null,
          env
        });
        tree.rootGroup.visible = false;
        this.exhibits.tree = tree;
        return tree;
      }
    }

    if (type === 'dna') {
      const deps = [
        ['DNANucleobaseData', 'DNABases/src/DNANucleobaseData.js'],
        ['DNAMoleculeView', 'DNABases/src/DNAMoleculeView.js'],
        ['DNADoubleHelixView', 'DNABases/src/DNADoubleHelixView.js'],
        ['DNABases', 'DNABases/src/DNABases.js']
      ];
      for (const [gn, rel] of deps) {
        await ThreeJSLoader.loadGlobal(gn, this._resolveUrl(rel));
      }
      if (typeof globalThis.DNABases?.mountHoloExhibit === 'function') {
        const dnaEx = globalThis.DNABases.mountHoloExhibit(appCtx, this.exhibitPivot, {
          position: [0, 0.72, 0],
          scale: 0.039,
          env
        });
        dnaEx.rootGroup.visible = false;
        this.exhibits.dna = dnaEx;
        return dnaEx;
      }
    }

    if (type === 'pumpkin') {
      await ThreeJSLoader.loadGlobal('HoloJackOLantern', this._resolveUrl('JackOLantern/src/HoloJackOLantern.js'));
      await ThreeJSLoader.loadGlobal('HoloJackOLanternUI', this._resolveUrl('JackOLantern/src/HoloJackOLanternUI.js'), { optional: true });
      if (typeof globalThis.HoloJackOLantern !== 'undefined') {
        const jack = globalThis.HoloJackOLantern.mountInto(appCtx, this.exhibitPivot, {
          position: [0, -0.02, 0],
          scale: 0.86,
          enabled: this.enabled,
          baseVisible: false,
          standHaloMode: true,
          auraVisible: true,
          interactive: Boolean(this.options.interactive),
          domElement: this.options.domElement || this.app?.renderer?.domElement || null,
          camera: this.options.camera || this.app?.camera || null,
          renderer: this.options.renderer || this.app?.renderer || null,
          env
        });
        jack.rootGroup.visible = false;
        this.exhibits.pumpkin = jack;
        return jack;
      }
    }

    return null;
  }

  async setExhibit(type = 'tree') {
    const nextType = (type === 'none' || HoloProjectorStand.EXHIBIT_ORDER.includes(type)) ? type : 'tree';
    this.exhibitType = nextType;
    this.params.exhibit = nextType;

    // Hide all loaded exhibits first
    Object.entries(this.exhibits).forEach(([k, ex]) => {
      if (ex?.rootGroup) ex.rootGroup.visible = false;
    });

    if (nextType === 'none') {
      this._activeExhibit = null;
      this._notifyState();
      return null;
    }

    const token = Symbol('exhibitLoad');
    this._loadingExhibit = token;
    const ex = await this._ensureExhibitBuilt(nextType);
    if (this._loadingExhibit !== token) return ex;

    Object.entries(this.exhibits).forEach(([k, item]) => {
      if (item?.rootGroup) item.rootGroup.visible = (k === nextType);
    });

    this._activeExhibit = ex;
    if (ex && typeof ex.setEnabled === 'function') {
      ex.setEnabled(this.enabled);
    }

    if (this.enabled) {
      this._booting = true;
      this._bootElapsed = 0.0;
      this.emergeProgress = 0.05;
    }

    this._notifyState();
    return ex;
  }

  cycleExhibit() {
    const ord = HoloProjectorStand.EXHIBIT_ORDER;
    const idx = ord.indexOf(this.exhibitType);
    const next = ord[(idx + 1) % ord.length];
    return this.setExhibit(next);
  }

  setEnabled(on) {
    const next = Boolean(on);
    const changed = next !== this.enabled;
    this.enabled = next;
    if (changed) {
      this._playAnalogSound(this.enabled, false);
    }
    if (this.enabled) {
      this._booting = true;
      this._bootElapsed = 0.0;
    } else {
      this._booting = false;
    }
    if (this._activeExhibit && typeof this._activeExhibit.setEnabled === 'function') {
      this._activeExhibit.setEnabled(this.enabled);
    }
    this._notifyState();
    return this.enabled;
  }

  toggle() {
    return this.setEnabled(!this.enabled);
  }

  triggerEffect(mode = null) {
    this._fxTick++;
    if (!this.enabled) {
      this.setEnabled(true);
      return true;
    }
    if (this.exhibitType === 'tree' && this.exhibits.tree) {
      const modes = ['joySurge', 'cyberArc', 'prismCascade'];
      this.exhibits.tree.triggerEffect(mode || modes[this._fxTick % modes.length]);
    } else if (this.exhibitType === 'dna' && this.exhibits.dna) {
      const modes = ['unzipDance', 'codeWave', 'coreBreath'];
      this.exhibits.dna.triggerEffect(mode || modes[(this._fxTick - 1) % modes.length]);
    } else if (this.exhibitType === 'pumpkin' && this.exhibits.pumpkin) {
      const modes = ['inferno', 'witchfire', 'spook', 'cackle'];
      this.exhibits.pumpkin.triggerEffect(mode || modes[this._fxTick % modes.length]);
    }
    this._notifyState();
    return true;
  }

  openActiveControls(env = null) {
    this._controlsTick++;
    const targetEnv = env || this.options.env || null;
    if (this._activeExhibit && typeof this._activeExhibit.openControlsDialog === 'function') {
      return this._activeExhibit.openControlsDialog(targetEnv);
    }
    return this.openControlsDialog(targetEnv);
  }

  setParams(partial = {}) {
    if (!partial || typeof partial !== 'object') return { ...this.params };
    if (partial.enabled !== undefined) this.setEnabled(partial.enabled);
    if (partial.exhibit !== undefined && partial.exhibit !== this.exhibitType) {
      this.setExhibit(partial.exhibit);
    }
    Object.assign(this.params, partial);
    if (partial.standScale !== undefined && this.rootGroup) {
      this.rootGroup.scale.setScalar(Number(this.params.standScale) || 1.0);
    }
    if (partial.exhibitScale !== undefined && this.exhibitPivot) {
      this._baseExhibitScale = Number(this.params.exhibitScale) || 1.0;
    }
    this._notifyState();
    return { ...this.params };
  }

  handlePluginSignal(action, value = 1, delta = 0) {
    if (action === 'toggle') return this.toggle();
    if (action === 'cycleExhibit') { this.cycleExhibit(); return true; }
    if (action === 'triggerFx') { this.triggerEffect(); return true; }
    if (this._activeExhibit && typeof this._activeExhibit.handlePluginSignal === 'function') {
      return this._activeExhibit.handlePluginSignal(action, value, delta);
    }
    return false;
  }

  update(dtSec = 0.016) {
    if (!this.rootGroup) return;
    const dt = Math.min(0.1, Math.max(0, dtSec));
    const nowSec = performance.now() * 0.001;
    const tmpCol = this._tmpCol;

    if (this.enabled && this.params.autoCycleExhibits) {
      this._cycleTimer -= dt;
      if (this._cycleTimer <= 0) {
        this._cycleTimer = Math.max(8, Number(this.params.autoCycleSec) || 22);
        this.cycleExhibit();
      }
    }

    let sputter = 1.0;
    if (this.enabled) {
      if (this._booting) {
        this._bootElapsed += dt;
        if (this._bootElapsed < 0.28) {
          this.emergeProgress = 0.0;
          sputter = Math.random() > 0.35 ? 1.1 : 0.08;
        } else if (this._bootElapsed < 1.35) {
          this.emergeProgress = Math.min(1.0, (this._bootElapsed - 0.28) / 0.95);
          sputter = Math.random() < 0.16 * (1 - this.emergeProgress) ? 0.25 : 0.85 + 0.25 * Math.sin(nowSec * 36);
        } else {
          this.emergeProgress = 1.0;
          this._booting = false;
        }
      } else {
        this.emergeProgress += (1.0 - this.emergeProgress) * Math.min(1.0, dt * 3.5);
      }
    } else {
      this._booting = false;
      this.emergeProgress += (0.0 - this.emergeProgress) * Math.min(1.0, dt * 3.0);
      if (this.emergeProgress < 0.002) this.emergeProgress = 0.0;
    }

    // Choose projector iris palette based on active cartridge
    const meta = HoloProjectorStand.EXHIBIT_META[this.exhibitType] || HoloProjectorStand.EXHIBIT_META.tree;
    if (this.exhibitType === 'tree') {
      tmpCol.setHSL((nowSec * 0.07) % 1, 0.88, 0.55);
    } else if (this.exhibitType === 'dna') {
      const dnaCols = [0xd6429b, 0xf06a2b, 0x166cb8, 0x8fc438];
      const idx = Math.floor(nowSec * 0.45) % dnaCols.length;
      const next = (idx + 1) % dnaCols.length;
      const f = (nowSec * 0.45) % 1;
      tmpCol.setHex(dnaCols[idx]).lerp(new this.THREE.Color(dnaCols[next]), f);
    } else {
      tmpCol.setHex(meta.color);
    }

    if (this._powerBtnLedMat) {
      if (this.enabled) {
        this._powerBtnLedMat.color.setHex(0x10b981);
        this._powerBtnLedMat.emissive.setHex(0x10ff88);
        this._powerBtnLedMat.emissiveIntensity = 1.35 * sputter;
      } else {
        this._powerBtnLedMat.color.setHex(0xf59e0b);
        this._powerBtnLedMat.emissive.setHex(0xff8800);
        this._powerBtnLedMat.emissiveIntensity = 0.75 + 0.65 * Math.sin(nowSec * 3.4);
      }
    }

    if (this._exhibitBtnLedMat) {
      this._exhibitBtnLedMat.color.setHex(meta.color);
      this._exhibitBtnLedMat.emissive.setHex(meta.color);
      this._exhibitBtnLedMat.emissiveIntensity = this.enabled ? 1.25 : 0.45;
    }

    if (this.irisCoreMat) {
      this.irisCoreMat.emissive.copy(tmpCol);
      this.irisCoreMat.emissiveIntensity = this.enabled ? (1.55 + Math.sin(nowSec * 4.8) * 0.35) * sputter : 0.22;
    }

    this.tubeGlowMats.forEach((tm, idx) => {
      tm.emissive.copy(tmpCol);
      tm.emissiveIntensity = this.enabled ? (1.2 + 0.35 * Math.sin(nowSec * 4.2 + idx)) * sputter : 0.18;
    });

    if (this.beamCone && this.beamMat) {
      this.beamCone.visible = this.emergeProgress > 0.02 && this.params.beamOpacity > 0.01;
      this.beamMat.color.copy(tmpCol);
      this.beamMat.opacity = this.params.beamOpacity * 0.32 * this.emergeProgress * sputter;
    }

    const vis = this.emergeProgress > 0.005;
    if (this.exhibitPivot) {
      this.exhibitPivot.visible = vis;
      const e = this.emergeProgress;
      const easeOut = 1.0 - Math.pow(1.0 - e, 3);
      const userS = Number(this.params.exhibitScale) || 1.0;

      // Tree manages its own internal emerge scale; DNA & Pumpkin use pivot emerge
      if (this.exhibitType === 'tree') {
        this.exhibitPivot.scale.setScalar(userS);
      } else {
        const radExpand = (0.14 + 0.86 * easeOut) * userS;
        this.exhibitPivot.scale.set(radExpand, Math.max(0.01, easeOut * userS), radExpand);
      }
    }

    if (vis && this._activeExhibit && typeof this._activeExhibit.update === 'function') {
      this._activeExhibit.update(dt);
    }
  }

  _playAnalogSound(isOn = true, clickOnly = false) {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      if (!this._analogAudioCtx || this._analogAudioCtx.state === 'closed') {
        this._analogAudioCtx = new AudioCtx();
      }
      if (this._analogAudioCtx.state === 'suspended') {
        this._analogAudioCtx.resume().catch(() => {});
      }
      const ctx = this._analogAudioCtx;
      const now = ctx.currentTime;

      const clickOsc = ctx.createOscillator();
      const clickGain = ctx.createGain();
      clickOsc.type = 'square';
      clickOsc.frequency.setValueAtTime(isOn ? 185 : 135, now);
      clickOsc.frequency.exponentialRampToValueAtTime(48, now + 0.045);
      clickGain.gain.setValueAtTime(0.075, now);
      clickGain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
      clickOsc.connect(clickGain);
      clickGain.connect(ctx.destination);
      clickOsc.start(now);
      clickOsc.stop(now + 0.055);

      if (clickOnly) return;

      const humOsc = ctx.createOscillator();
      const humGain = ctx.createGain();
      humOsc.type = 'sawtooth';
      humOsc.frequency.setValueAtTime(isOn ? 62 : 220, now + 0.04);
      humOsc.frequency.exponentialRampToValueAtTime(isOn ? 240 : 54, now + (isOn ? 0.62 : 0.35));
      humGain.gain.setValueAtTime(0.001, now + 0.04);
      humGain.gain.linearRampToValueAtTime(0.04, now + 0.14);
      humGain.gain.exponentialRampToValueAtTime(0.001, now + (isOn ? 0.68 : 0.38));
      humOsc.connect(humGain);
      humGain.connect(ctx.destination);
      humOsc.start(now + 0.04);
      humOsc.stop(now + (isOn ? 0.70 : 0.40));
    } catch (e) {}
  }

  createControlsElement() {
    const el = (tag, attrs = {}, children = []) => typeof makeElement === 'function' ? makeElement(tag, attrs, children) : document.createElement(tag);

    const mkBtn = (txt, bg, fn) => el('button', {
      style: {
        flex: '1', padding: '6px 6px', background: bg, color: '#f8fafc',
        border: '1px solid rgba(255,255,255,0.16)', borderRadius: '6px',
        fontWeight: '700', fontSize: '11px', cursor: 'pointer'
      },
      onclick: fn
    }, txt);

    const btnPower = mkBtn(this.enabled ? '⚡ Power ON' : '⚫ Power OFF', this.enabled ? '#065f46' : '#334155', () => this.toggle());
    const btnFx = mkBtn('✨ Trigger FX', '#0f4c5c', () => this.triggerEffect());
    const btnOpenEx = mkBtn('⚙ Open Active Exhibit Controls', '#3b2810', () => this.openActiveControls());

    const exBtns = {};
    const exRow = el('div', { style: { display: 'flex', gap: '5px', marginBottom: '8px' } }, [
      ['tree', '🎄 Tree'],
      ['dna', '🧬 DNA'],
      ['pumpkin', '🎃 Pumpkin']
    ].map(([id, lbl]) => {
      const b = mkBtn(lbl, '#1e293b', () => this.setExhibit(id));
      exBtns[id] = b;
      return b;
    }));

    const sliders = {};
    const mkSlider = (label, key, min, max, step, fmt) => {
      const valEl = el('span', { style: { float: 'right', color: '#fde68a', fontWeight: 'bold' } }, fmt(this.params[key]));
      const inp = el('input', {
        type: 'range', min: String(min), max: String(max), step: String(step), value: String(this.params[key]),
        style: { width: '100%', accentColor: '#d9a441', marginBottom: '5px' },
        oninput: (e) => {
          const v = parseFloat(e.target.value);
          this.setParams({ [key]: v });
          valEl.textContent = fmt(v);
        }
      });
      sliders[key] = { inp, valEl, fmt };
      return el('div', { style: { fontSize: '10.5px', color: '#cbd5e1' } }, [label, valEl, inp]);
    };

    const autoChk = el('input', {
      type: 'checkbox', checked: Boolean(this.params.autoCycleExhibits),
      onchange: (e) => this.setParams({ autoCycleExhibits: e.target.checked })
    });

    const panel = el('div', { style: { fontFamily: 'system-ui, sans-serif', fontSize: '11px', color: '#e2e8f0' } }, [
      el('div', { style: { display: 'flex', gap: '5px', marginBottom: '8px' } }, [btnPower, btnFx]),
      el('div', { style: { fontSize: '10.5px', color: '#94a3b8', fontWeight: '700', marginBottom: '4px' } }, 'Projected Cartridge'),
      exRow,
      el('div', { style: { display: 'flex', marginBottom: '8px' } }, [btnOpenEx]),
      mkSlider('Projection Scale', 'exhibitScale', 0.45, 1.65, 0.05, (v) => `${v.toFixed(2)}×`),
      mkSlider('Projector Beam Cone', 'beamOpacity', 0.0, 0.85, 0.02, (v) => `${Math.round(v * 100)}%`),
      el('label', { style: { display: 'flex', alignItems: 'center', gap: '6px', margin: '6px 0', fontSize: '11px', color: '#fde68a', cursor: 'pointer' } }, [
        autoChk, 'Auto-Cycle Between All 3 Exhibits'
      ]),
      mkSlider('Cycle Interval (sec)', 'autoCycleSec', 8, 60, 2, (v) => `${Math.round(v)}s`)
    ]);

    this._uiBindings.push({ panel, btnPower, exBtns, sliders, autoChk });
    this._syncStandUI();
    return panel;
  }

  _syncStandUI() {
    this._uiBindings = this._uiBindings.filter((b) => document.contains(b.panel) || b.panel.isConnected);
    for (const b of this._uiBindings) {
      if (b.btnPower) {
        b.btnPower.textContent = this.enabled ? '⚡ Power ON' : '⚫ Power OFF';
        b.btnPower.style.background = this.enabled ? '#065f46' : '#334155';
      }
      Object.entries(b.exBtns || {}).forEach(([id, btn]) => {
        const active = this.exhibitType === id;
        btn.style.background = active ? '#4338ca' : '#1e293b';
        btn.style.borderColor = active ? 'rgba(165,180,252,0.75)' : 'rgba(255,255,255,0.16)';
      });
      if (b.autoChk) b.autoChk.checked = Boolean(this.params.autoCycleExhibits);
      Object.entries(b.sliders || {}).forEach(([k, s]) => {
        if (this.params[k] !== undefined) {
          s.inp.value = String(this.params[k]);
          s.valEl.textContent = s.fmt(this.params[k]);
        }
      });
    }
  }

  openControlsDialog(env = null) {
    if (this.standDialog && this.standDialog.element && document.body.contains(this.standDialog.element)) {
      this.standDialog.bringToFront();
      this._syncStandUI();
      return this.standDialog;
    }
    if (typeof UITools === 'undefined' || typeof UITools.makeDialog !== 'function') return null;
    const content = this.createControlsElement();
    this.standDialog = UITools.makeDialog({
      env: env || this.options.env || null,
      title: '🔮 Steampunk Hologram Stand',
      contentElement: content,
      size: [305, 'auto'],
      position: [18, 22],
      onClose: () => { this.standDialog = null; }
    });
    return this.standDialog;
  }

  dispose() {
    if (this._cleanupClick) {
      this._cleanupClick();
      this._cleanupClick = null;
    }
    if (this._analogAudioCtx && this._analogAudioCtx.state !== 'closed') {
      try { this._analogAudioCtx.close(); } catch (e) {}
    }
    this._analogAudioCtx = null;

    if (this.standDialog && typeof this.standDialog.close === 'function') {
      try { this.standDialog.close(); } catch (e) {}
    }
    this.standDialog = null;
    this._uiBindings = [];

    Object.values(this.exhibits).forEach((ex) => {
      try { ex?.dispose?.(); } catch (e) {}
    });
    this.exhibits = { tree: null, dna: null, pumpkin: null };
    this._activeExhibit = null;
    this._baseButtons = [];

    if (this.rootGroup) {
      if (this.rootGroup.parent) this.rootGroup.parent.remove(this.rootGroup);
      this.rootGroup.traverse((c) => {
        c.geometry?.dispose?.();
        if (c.material) {
          if (Array.isArray(c.material)) c.material.forEach((m) => m.dispose?.());
          else c.material.dispose?.();
        }
      });
      this.rootGroup = null;
    }
    this.tubeGlowMats = [];
  }
}

globalThis.HoloProjectorStand = HoloProjectorStand;
if (typeof module !== 'undefined' && module.exports) module.exports = HoloProjectorStand;