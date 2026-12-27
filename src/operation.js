// ---------------------------------------------------------------------------
// Operation mode — a chained mission across the whole map. Six objectives
// take the player from the perimeter to the fuel depot, the helipad, the
// comms array, a juggernaut boss fight and finally exfiltration. The wave
// director keeps spawning throughout, so an operation is a 15-25 minute
// firefight that moves through every district of the map.
// ---------------------------------------------------------------------------

export class Operation {
  constructor(game) {
    this.game = game;
    this.active = false;
    this.completed = false;
    this.index = 0;
    this.timer = 0;      // hold-zone progress (seconds)
    this.kills = 0;      // eliminate-objective progress
    this.destroyed = 0;  // destroy-objective progress
    this.boss = null;    // active boss enemy
    this.objectives = [];
  }

  _buildObjectives() {
    const sites = this.game.map.sites;
    return [
      { type: 'eliminate', title: 'SECURE THE PERIMETER', desc: 'Eliminate 10 hostiles', need: 10, marker: null },
      { type: 'destroy', title: 'DESTROY THE FUEL DEPOT', desc: 'Blow the 3 fuel tanks in the SW corner', need: 3, kind: 'fuel', marker: sites.fuelDepot },
      { type: 'hold', title: 'HOLD THE HELIPAD', desc: 'Stay on the pad for 30 seconds', need: 30, marker: sites.helipad, radius: 9 },
      { type: 'destroy', title: 'SILENCE THE COMMS ARRAY', desc: 'Destroy the 2 radar dishes in the NE corner', need: 2, kind: 'radar', marker: sites.commsArray },
      { type: 'boss', title: 'ELIMINATE THE JUGGERNAUT', desc: 'Bring down the boss and its escorts', need: 1, marker: null },
      { type: 'extract', title: 'EXFILTRATE', desc: 'Reach the south gate extraction zone', need: 1, marker: sites.extract, radius: 7 },
    ];
  }

  start() {
    this.active = true;
    this.completed = false;
    this.index = 0;
    this.boss = null;
    this.objectives = this._buildObjectives();
    this._beginObjective(0);
  }

  stop() {
    this.active = false;
    this.boss = null;
  }

  /** Called on player respawn — the manager clears all enemies, so respawn
   *  the boss if the boss objective is still active. */
  onRespawn() {
    const obj = this.current;
    if (obj && obj.type === 'boss' && (!this.boss || !this.boss.alive)) {
      this.boss = this.game.manager.spawnBoss();
    }
  }

  get current() {
    return this.objectives[this.index] ?? null;
  }

  _beginObjective(i) {
    this.index = i;
    this.timer = 0;
    this.kills = 0;
    this.destroyed = 0;
    const obj = this.current;
    if (!obj) return;
    const g = this.game;
    g.hud.announce(`OBJECTIVE ${i + 1}/${this.objectives.length}`, obj.title, 3.2);
    if (obj.type === 'boss') {
      this.boss = g.manager.spawnBoss();
      const p = g.player.position;
      g.manager.spawnAt('rusher', p.x + 6, p.z - 6);
      g.manager.spawnAt('grunt', p.x - 6, p.z - 6);
    } else if (obj.type === 'hold') {
      // attackers converge on the helipad while it is being held
      const s = obj.marker;
      g.manager.spawnAt('rusher', s.x + 8, s.z - 8);
      g.manager.spawnAt('grunt', s.x - 8, s.z - 6);
      g.manager.spawnAt('grunt', s.x + 4, s.z - 12);
    }
  }

  update(dt) {
    if (!this.active || this.completed) return;
    const g = this.game;
    const obj = this.current;
    if (!obj) return;
    const p = g.player.position;

    if (obj.type === 'hold') {
      const d = Math.hypot(p.x - obj.marker.x, p.z - obj.marker.z);
      if (g.player.alive && d < obj.radius) {
        this.timer += dt;
        if (this.timer >= obj.need) this._complete();
      } else if (this.timer > 0) {
        // progress decays when the player leaves the zone
        this.timer = Math.max(0, this.timer - dt * 0.5);
      }
    } else if (obj.type === 'extract') {
      const d = Math.hypot(p.x - obj.marker.x, p.z - obj.marker.z);
      if (g.player.alive && d < obj.radius) this._complete();
    } else if (obj.type === 'boss') {
      if (this.boss && !this.boss.alive) this._complete();
    }
  }

  onEnemyKilled(enemy) {
    if (!this.active || this.completed) return;
    const obj = this.current;
    if (!obj) return;
    if (obj.type === 'eliminate') {
      this.kills++;
      if (this.kills >= obj.need) this._complete();
    } else if (obj.type === 'boss' && enemy === this.boss) {
      this._complete();
    }
  }

  onPropDestroyed(prop) {
    if (!this.active || this.completed) return;
    const obj = this.current;
    if (!obj || obj.type !== 'destroy') return;
    if (prop.kind !== obj.kind) return;
    this.destroyed++;
    if (this.destroyed >= obj.need) this._complete();
  }

  _complete() {
    const g = this.game;
    const obj = this.current;
    const bonus = 750 + this.index * 250;
    g.score += bonus;
    g.hud.announce('OBJECTIVE COMPLETE', `${obj.title}   +${bonus}`, 3);
    g.hud.scorePopup(`OBJECTIVE +${bonus}`);
    g.audio.killConfirm(true);
    if (this.index + 1 >= this.objectives.length) this._finish();
    else this._beginObjective(this.index + 1);
  }

  _finish() {
    this.completed = true;
    this.active = false;
    const g = this.game;
    g.score += 5000;
    g.hud.announce('OPERATION COMPLETE', 'EXFILTRATION SUCCESSFUL   +5000', 5);
    g.finishOperation();
  }

  /** HUD state for the objective panel + minimap marker. */
  getHudState() {
    if (!this.active && !this.completed) return null;
    const obj = this.current;
    if (!obj) return null;
    let progress = null;
    if (obj.type === 'eliminate') progress = { value: this.kills, need: obj.need, label: `${this.kills}/${obj.need}` };
    else if (obj.type === 'destroy') progress = { value: this.destroyed, need: obj.need, label: `${this.destroyed}/${obj.need}` };
    else if (obj.type === 'hold') progress = { value: this.timer, need: obj.need, label: `${Math.max(0, Math.ceil(obj.need - this.timer))}s` };
    let marker = obj.marker ?? null;
    if (obj.type === 'boss' && this.boss && this.boss.alive) {
      marker = { x: this.boss.position.x, z: this.boss.position.z };
    }
    return {
      index: this.index,
      total: this.objectives.length,
      title: obj.title,
      desc: obj.desc,
      progress,
      marker,
      completed: this.completed,
    };
  }
}
