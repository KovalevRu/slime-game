import { getShiftEvent } from "../domain/mission.ts";
import { getSolarEnergy } from "../domain/model.ts";
import { getLiveAllocation, type LiveGame } from "../game/engine.ts";
import {
  BUILDING_ZONES,
  CABLE_PATHS,
  PUDDLES,
  STREETLAMPS,
  SWITCH_POLES,
  TREES,
  VILLAGE_ROADS,
} from "./villageLayout.ts";
import {
  VIEW_HEIGHT,
  VIEW_WIDTH,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type BugEntity,
  type BuildingZone,
  type NpcEntity,
  type PlayerEntity,
  type Vec2,
  type WorldState,
} from "./types.ts";

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function drawTerrainAndRiver(ctx: CanvasRenderingContext2D, shiftNum: number, time: number): void {
  const grad = ctx.createLinearGradient(0, 0, 0, WORLD_HEIGHT);
  if (shiftNum >= 2) {
    grad.addColorStop(0, "#1c201b");
    grad.addColorStop(1, "#161915");
  } else {
    grad.addColorStop(0, "#272d22");
    grad.addColorStop(1, "#1f241b");
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);

  ctx.fillStyle = "rgba(82, 95, 62, 0.2)";
  for (let gx = 90; gx < 1500; gx += 180) {
    for (let gy = 80; gy < WORLD_HEIGHT; gy += 160) {
      ctx.beginPath();
      ctx.ellipse(gx + ((gy * 7) % 45), gy, 64, 34, 0.25, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Eastern river
  ctx.fillStyle = "#4d463a";
  ctx.beginPath();
  ctx.moveTo(1560, 0);
  ctx.bezierCurveTo(1525, 380, 1605, 820, 1545, WORLD_HEIGHT);
  ctx.lineTo(WORLD_WIDTH, WORLD_HEIGHT);
  ctx.lineTo(WORLD_WIDTH, 0);
  ctx.closePath();
  ctx.fill();

  const riverGrad = ctx.createLinearGradient(1565, 0, WORLD_WIDTH, 0);
  riverGrad.addColorStop(0, "#24495c");
  riverGrad.addColorStop(0.5, "#2f5f75");
  riverGrad.addColorStop(1, "#224354");
  ctx.fillStyle = riverGrad;
  ctx.beginPath();
  ctx.moveTo(1585, 0);
  ctx.bezierCurveTo(1550, 380, 1630, 820, 1570, WORLD_HEIGHT);
  ctx.lineTo(WORLD_WIDTH, WORLD_HEIGHT);
  ctx.lineTo(WORLD_WIDTH, 0);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = "rgba(182, 224, 240, 0.2)";
  ctx.lineWidth = 2;
  for (let i = 0; i < 10; i += 1) {
    const wx = 1615 + (i % 3) * 58;
    const wy = ((i * 130 + time * 42) % (WORLD_HEIGHT + 80)) - 40;
    ctx.beginPath();
    ctx.moveTo(wx, wy);
    ctx.lineTo(wx - 4, wy + 34);
    ctx.stroke();
  }

  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const road of VILLAGE_ROADS) {
    ctx.strokeStyle = "#3a352c";
    ctx.lineWidth = 54;
    ctx.beginPath();
    ctx.moveTo(road[0]!.x, road[0]!.y);
    for (let i = 1; i < road.length; i += 1) ctx.lineTo(road[i]!.x, road[i]!.y);
    ctx.stroke();

    ctx.strokeStyle = "#4b4438";
    ctx.lineWidth = 40;
    ctx.stroke();
  }

  for (const p of PUDDLES) {
    ctx.fillStyle = "rgba(62, 95, 112, 0.42)";
    ctx.beginPath();
    ctx.ellipse(p.x, p.y, p.rx, p.ry, 0, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawScorchDecals(ctx: CanvasRenderingContext2D, world: WorldState): void {
  for (const decal of world.scorchDecals) {
    const grad = ctx.createRadialGradient(decal.x, decal.y, 4, decal.x, decal.y, decal.radius);
    grad.addColorStop(0, "rgba(18, 14, 12, 0.78)");
    grad.addColorStop(0.6, "rgba(42, 28, 18, 0.45)");
    grad.addColorStop(1, "rgba(42, 28, 18, 0)");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(decal.x, decal.y, decal.radius, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawBloodDecals(ctx: CanvasRenderingContext2D, world: WorldState): void {
  for (const decal of world.bloodDecals) {
    ctx.fillStyle = decal.color;
    ctx.beginPath();
    ctx.ellipse(decal.x, decal.y, decal.radius, decal.radius * 0.72, 0.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(decal.x + decal.radius * 0.65, decal.y - decal.radius * 0.2, decal.radius * 0.4, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawTreesAndLamps(ctx: CanvasRenderingContext2D, residentialPowered: boolean, time: number): void {
  for (const tree of TREES) {
    ctx.fillStyle = "rgba(0,0,0,0.34)";
    ctx.beginPath();
    ctx.ellipse(tree.x + 6, tree.y + 10, tree.r * 0.95, tree.r * 0.65, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = tree.kind === "birch" ? "#cfc8ba" : "#4a3829";
    ctx.fillRect(tree.x - 3, tree.y, 6, 12);

    ctx.fillStyle = tree.kind === "birch" ? "#456339" : "#263f26";
    ctx.beginPath();
    ctx.arc(tree.x, tree.y - 2, tree.r, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = tree.kind === "birch" ? "#5a7c48" : "#355432";
    ctx.beginPath();
    ctx.arc(tree.x - 5, tree.y - 6, tree.r * 0.66, 0, Math.PI * 2);
    ctx.fill();
  }

  for (const lamp of STREETLAMPS) {
    if (residentialPowered) {
      const glow = ctx.createRadialGradient(lamp.x, lamp.y, 4, lamp.x, lamp.y, 72 + Math.sin(time * 2) * 3);
      glow.addColorStop(0, "rgba(244, 188, 86, 0.36)");
      glow.addColorStop(1, "rgba(244, 188, 86, 0)");
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(lamp.x, lamp.y, 74, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = "#4d483e";
    ctx.beginPath();
    ctx.arc(lamp.x, lamp.y, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = residentialPowered ? "#ffd170" : "#3a3731";
    ctx.beginPath();
    ctx.arc(lamp.x, lamp.y, 3, 0, Math.PI * 2);
    ctx.fill();
  }
}

function pointOnPath(points: readonly Vec2[], t: number): Vec2 {
  let totalLen = 0;
  const segLens: number[] = [];
  for (let i = 0; i < points.length - 1; i += 1) {
    const len = Math.hypot(points[i + 1]!.x - points[i]!.x, points[i + 1]!.y - points[i]!.y);
    segLens.push(len);
    totalLen += len;
  }
  let target = t * totalLen;
  for (let i = 0; i < segLens.length; i += 1) {
    const seg = segLens[i]!;
    if (target <= seg || i === segLens.length - 1) {
      const frac = seg > 0 ? target / seg : 0;
      return {
        x: points[i]!.x + (points[i + 1]!.x - points[i]!.x) * frac,
        y: points[i]!.y + (points[i + 1]!.y - points[i]!.y) * frac,
      };
    }
    target -= seg;
  }
  return points[0]!;
}

function drawCables(ctx: CanvasRenderingContext2D, game: LiveGame, time: number): void {
  const { state, switches, batteryMode } = game;
  const { allocation, overloaded } = getLiveAllocation(game);

  for (const cable of CABLE_PATHS) {
    const isBroken = cable.kind === "branch" && state.assets.branchDamaged;
    const isOff =
      (cable.kind === "residential" && !switches.residential) ||
      (cable.kind === "pump" && !switches.pump) ||
      (cable.kind === "workshop" && !switches.workshop) ||
      (cable.kind === "branch" && (!switches.branch || !switches.residential || state.assets.branchDamaged));

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    if (isBroken) {
      ctx.strokeStyle = "#d96245";
      ctx.lineWidth = 4;
      ctx.setLineDash([8, 7]);
      ctx.beginPath();
      ctx.moveTo(cable.points[0]!.x, cable.points[0]!.y);
      for (let i = 1; i < cable.points.length; i += 1) ctx.lineTo(cable.points[i]!.x, cable.points[i]!.y);
      ctx.stroke();
      ctx.restore();
      continue;
    }

    ctx.strokeStyle = "#14120f";
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.moveTo(cable.points[0]!.x, cable.points[0]!.y);
    for (let i = 1; i < cable.points.length; i += 1) ctx.lineTo(cable.points[i]!.x, cable.points[i]!.y);
    ctx.stroke();

    let wireColor = overloaded ? "#e06d44" : "#d99d3b";
    let pulseColor = "#ffe8a3";
    if (isOff) wireColor = "#555046";
    else if (cable.kind === "battery") {
      wireColor = batteryMode === "charge" ? "#81a862" : batteryMode === "discharge" ? "#e69a3c" : "#787264";
      pulseColor = batteryMode === "charge" ? "#d9f0be" : "#ffe6ad";
    }

    ctx.strokeStyle = wireColor;
    ctx.lineWidth = 4;
    if (isOff) ctx.setLineDash([5, 6]);
    ctx.stroke();
    ctx.restore();

    const shouldPulse = !isOff && (cable.kind !== "battery" || batteryMode !== "reserve");
    if (shouldPulse) {
      const flowSpeed =
        cable.kind === "residential"
          ? 0.25 + allocation.residential * 0.08
          : cable.kind === "pump"
            ? 0.25 + allocation.pump * 0.08
            : cable.kind === "workshop"
              ? 0.25 + allocation.workshop * 0.08
              : 0.42;

      const reverse = cable.kind === "battery" && batteryMode === "charge";
      for (let k = 0; k < 3; k += 1) {
        let frac = (time * flowSpeed + k / 3) % 1;
        if (reverse) frac = 1 - frac;
        const pt = pointOnPath(cable.points, frac);
        ctx.fillStyle = pulseColor;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 4, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
}

function drawSwitchPoles(ctx: CanvasRenderingContext2D, game: LiveGame, world: WorldState): void {
  for (const pole of SWITCH_POLES) {
    const broken = pole.id === "branch" && game.state.assets.branchDamaged;
    const on = !broken && game.switches[pole.id];
    const isNear = world.nearestTarget?.kind === "switch" && world.nearestTarget.pole.id === pole.id;

    ctx.fillStyle = "#24211b";
    ctx.strokeStyle = isNear ? "#f5c25b" : broken ? "#d96245" : on ? "#84ab67" : "#706a5d";
    ctx.lineWidth = isNear ? 3 : 2;
    ctx.beginPath();
    ctx.arc(pole.x, pole.y, 17, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.strokeStyle = broken ? "#ff9885" : on ? "#f5d78e" : "#a89e8c";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(pole.x - 6, pole.y + 4);
    ctx.lineTo(pole.x + (on ? 7 : -2), pole.y - (on ? 6 : 8));
    ctx.stroke();

    const tag = broken ? "ОБРЫВ" : on ? "ВКЛ" : "ВЫКЛ";
    ctx.fillStyle = "rgba(23, 22, 19, 0.92)";
    drawRoundedRect(ctx, pole.x - 21, pole.y + 19, 42, 15, 4);
    ctx.fill();
    ctx.fillStyle = broken ? "#ffc2b5" : on ? "#e3f2d5" : "#c4baaa";
    ctx.font = "bold 9px monospace";
    ctx.textAlign = "center";
    ctx.fillText(tag, pole.x, pole.y + 30);
  }
}

function drawSwordPedestal(ctx: CanvasRenderingContext2D, world: WorldState): void {
  const { x, y, taken } = world.swordPedestal;
  ctx.fillStyle = "#2d2821";
  ctx.strokeStyle = !taken && world.bugs.length > 0 ? "#ffe074" : "#6c614d";
  ctx.lineWidth = 2;
  drawRoundedRect(ctx, x - 20, y - 12, 40, 24, 6);
  ctx.fill();
  ctx.stroke();

  if (taken) {
    ctx.fillStyle = "rgba(180, 170, 150, 0.5)";
    ctx.font = "9px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("Стойка меча", x, y + 23);
    return;
  }

  const pulse = 1 + Math.sin(world.time * (world.bugs.length > 0 ? 9 : 4)) * 0.16;
  ctx.fillStyle = world.bugs.length > 0 ? "rgba(255, 212, 92, 0.34)" : "rgba(124, 214, 232, 0.24)";
  ctx.beginPath();
  ctx.arc(x, y - 4, 26 * pulse, 0, Math.PI * 2);
  ctx.fill();

  const hover = Math.sin(world.time * 4.5) * 3;
  ctx.save();
  ctx.translate(x, y - 5 + hover);
  ctx.rotate(-Math.PI / 4);
  ctx.strokeStyle = "#b9f3ff";
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(-14, 0);
  ctx.lineTo(18, 0);
  ctx.stroke();
  ctx.strokeStyle = "#e2a743";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(-8, -7);
  ctx.lineTo(-8, 7);
  ctx.moveTo(-19, 0);
  ctx.lineTo(-9, 0);
  ctx.stroke();
  ctx.restore();

  ctx.fillStyle = world.bugs.length > 0 ? "#ffe680" : "#b8effa";
  ctx.font = "bold 11px sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("⚔️ Энерго-меч", x, y - 28);
}

function drawPickups(ctx: CanvasRenderingContext2D, game: LiveGame, time: number): void {
  for (const pk of game.pickups) {
    const pulse = 1 + Math.sin(time * 6) * 0.12;
    ctx.fillStyle = "rgba(226, 167, 67, 0.26)";
    ctx.beginPath();
    ctx.arc(pk.x, pk.y, 20 * pulse, 0, Math.PI * 2);
    ctx.fill();

    // Brass cable reel
    ctx.fillStyle = "#b88234";
    ctx.strokeStyle = "#fae0aa";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(pk.x, pk.y, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = "#2b241a";
    ctx.beginPath();
    ctx.arc(pk.x, pk.y, 4, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#fae0aa";
    ctx.font = "bold 10px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(pk.label, pk.x, pk.y - 18);
  }
}

function drawBuilding(
  ctx: CanvasRenderingContext2D,
  zone: BuildingZone,
  game: LiveGame,
  world: WorldState,
): void {
  const { state, switches, batteryMode, craftJob } = game;
  const { allocation, overloaded } = getLiveAllocation(game);
  const x = zone.x - zone.w / 2;
  const y = zone.y - zone.h / 2;
  const isNear = world.nearestTarget?.kind === "building" && world.nearestTarget.zone.id === zone.id;

  ctx.fillStyle = "rgba(18, 16, 12, 0.48)";
  drawRoundedRect(ctx, x - 6, y - 4, zone.w + 14, zone.h + 16, 12);
  ctx.fill();

  let border = "#635a4a";
  let roofFill = "#353129";
  let statusBadge = "";
  let badgeColor = "#e8dfc8";

  if (zone.id === "diesel") {
    border = game.dieselHeat > 60 ? "#e06d44" : "#88ab6e";
    roofFill = "#40392e";
    statusBadge = game.liveFuel > 0.01 ? `x=${game.dieselLoad.toFixed(2)} · t°${Math.round(game.dieselHeat)}%` : "СУХОЙ БАК!";
    if (game.dieselHeat > 60) badgeColor = "#ffb49e";
  } else if (zone.id === "solar") {
    border = "#6990a3";
    roofFill = "#2b3338";
    statusBadge = `+${getSolarEnergy(state).toFixed(1)}${state.assets.inverterUpgraded ? " инв+" : ""}`;
  } else if (zone.id === "battery") {
    border = batteryMode === "charge" ? "#84ab67" : batteryMode === "discharge" ? "#e2a743" : "#6e6858";
    roofFill = "#323029";
    statusBadge = `${game.liveBattery.toFixed(2)}/${state.batteryCapacity.toFixed(1)}`;
  } else if (zone.id === "canteen") {
    border = world.canteenFedShift ? "#84ab67" : "#d99d3b";
    roofFill = "#4d3828";
    statusBadge = world.canteenFedShift ? "Смена сыта" : "[E] Подать ужин";
  } else if (zone.id === "substation") {
    border = overloaded ? "#e86343" : "#d99d3b";
    roofFill = overloaded ? "#45241e" : "#38342b";
    statusBadge = overloaded ? `ПЕРЕГРУЗКА!` : `λ=${game.pressureLambda.toFixed(2)}`;
    if (overloaded) badgeColor = "#ffb8a6";
  } else if (zone.id === "residential") {
    const pwr = allocation.residential;
    const on = switches.residential;
    border = !on ? "#635e54" : pwr < 3 ? "#d99d3b" : "#84ab67";
    roofFill = !on ? "#2b2823" : "#3a4031";
    statusBadge = !on ? "Отключён" : `Свет ${pwr.toFixed(2)} кВт`;
    badgeColor = !on ? "#aba292" : pwr < 3 ? "#f5cf87" : "#d5ebc4";
  } else if (zone.id === "pump") {
    const on = switches.pump;
    border = !on ? "#635e54" : "#5e93a8";
    roofFill = "#2a373d";
    statusBadge = !on ? "Насос выкл" : `Вода ${game.liveWater.toFixed(2)}`;
  } else if (zone.id === "workshop") {
    const on = switches.workshop;
    border = !on ? "#635e54" : craftJob ? "#e2a743" : "#84ab67";
    roofFill = "#3b3229";
    statusBadge = !on ? "Остановлена" : craftJob ? `Крафт ${Math.round(craftJob.progress * 100)}%` : "Готова";
  } else if (zone.id === "blocks") {
    const damaged = state.assets.branchDamaged;
    const powered = !damaged && switches.branch && switches.residential && allocation.residential >= 3;
    border = damaged ? "#d45c43" : powered ? "#84ab67" : "#d99d3b";
    roofFill = damaged ? "#422722" : powered ? "#3a4031" : "#3d3323";
    statusBadge = damaged ? "ОБРЫВ ЛИНИИ" : powered ? "Свет есть!" : "Рубильник выкл";
    badgeColor = damaged ? "#ffbeb0" : powered ? "#d5ebc4" : "#f5cf87";
  } else if (zone.id === "depot") {
    border = game.liveCable >= 1 && game.liveParts >= 0.5 ? "#84ab67" : "#786e5c";
    roofFill = "#383229";
    statusBadge = `Каб:${game.liveCable.toFixed(1)} Зап:${game.liveParts.toFixed(1)}`;
  }

  ctx.fillStyle = "#1f1c17";
  drawRoundedRect(ctx, x, y + 6, zone.w, zone.h, 8);
  ctx.fill();

  ctx.fillStyle = roofFill;
  ctx.strokeStyle = isNear ? "#ffd67e" : border;
  ctx.lineWidth = isNear ? 3.5 : 2.2;
  drawRoundedRect(ctx, x, y, zone.w, zone.h - 6, 8);
  ctx.fill();
  ctx.stroke();

  if (zone.id === "diesel") {
    ctx.fillStyle = "#5c4d3c";
    ctx.fillRect(x + 14, y + 14, 70, 50);
    ctx.fillStyle = "#a84434";
    ctx.beginPath();
    ctx.arc(x + 30, y + 76, 8, 0, Math.PI * 2);
    ctx.arc(x + 48, y + 76, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.save();
    ctx.translate(x + 128, y + 40);
    ctx.rotate(world.time * (1.5 + game.dieselLoad * 6));
    ctx.strokeStyle = game.dieselHeat > 60 ? "#ff8866" : "#e2a743";
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.arc(0, 0, 18, 0, Math.PI * 2);
    ctx.moveTo(-18, 0);
    ctx.lineTo(18, 0);
    ctx.moveTo(0, -18);
    ctx.lineTo(0, 18);
    ctx.stroke();
    ctx.restore();
  } else if (zone.id === "solar") {
    for (let r = 0; r < 2; r += 1) {
      for (let c = 0; c < 3; c += 1) {
        ctx.fillStyle = "#2d5166";
        ctx.strokeStyle = "#85b2c9";
        ctx.lineWidth = 1.2;
        ctx.fillRect(x + 18 + c * 50, y + 14 + r * 32, 42, 24);
        ctx.strokeRect(x + 18 + c * 50, y + 14 + r * 32, 42, 24);
      }
    }
  } else if (zone.id === "battery") {
    const ratio = Math.max(0, Math.min(1, game.liveBattery / state.batteryCapacity));
    ctx.fillStyle = "#191814";
    ctx.fillRect(x + 22, y + 22, 120, 34);
    ctx.fillStyle = batteryMode === "charge" ? "#84ab67" : "#e2a743";
    ctx.fillRect(x + 25, y + 25, 114 * ratio, 28);
    ctx.strokeStyle = "#786e5c";
    ctx.strokeRect(x + 22, y + 22, 120, 34);
  } else if (zone.id === "canteen") {
    ctx.fillStyle = "#8a5c3b";
    ctx.fillRect(x + 18, y + 18, 40, 26);
    ctx.fillRect(x + 108, y + 18, 40, 26);
    ctx.fillStyle = "#4d453a";
    ctx.beginPath();
    ctx.arc(x + 83, y + 31, 15, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#e3843b";
    ctx.beginPath();
    ctx.arc(x + 83, y + 31, 9, 0, Math.PI * 2);
    ctx.fill();
  } else if (zone.id === "substation") {
    for (let i = 0; i < 3; i += 1) {
      ctx.fillStyle = "#4a4337";
      ctx.beginPath();
      ctx.arc(x + 42 + i * 45, y + 46, 17, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = overloaded ? "#ff7755" : "#e2a743";
      ctx.lineWidth = 2.2;
      ctx.stroke();
    }
  } else if (zone.id === "residential" || zone.id === "blocks") {
    const lit =
      zone.id === "residential"
        ? switches.residential && allocation.residential >= 2.5
        : !state.assets.branchDamaged && switches.branch && switches.residential;
    for (let i = 0; i < 2; i += 1) {
      const hx = x + 18 + i * 80;
      const hy = y + 14;
      ctx.fillStyle = lit ? "#8a4b38" : "#403a34";
      drawRoundedRect(ctx, hx, hy, 68, 52, 5);
      ctx.fill();
      ctx.fillStyle = lit ? "#ffd578" : "#1c1a17";
      ctx.fillRect(hx + 12, hy + 32, 16, 14);
      ctx.fillRect(hx + 40, hy + 32, 16, 14);
    }
  } else if (zone.id === "pump") {
    const waterRatio = Math.max(0, Math.min(1, game.liveWater / 5));
    ctx.fillStyle = "#192024";
    ctx.beginPath();
    ctx.arc(x + 52, y + 44, 24, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#4d8ea8";
    ctx.beginPath();
    ctx.arc(x + 52, y + 44, 21 * waterRatio, 0, Math.PI * 2);
    ctx.fill();
    ctx.save();
    ctx.translate(x + 120, y + 44);
    ctx.rotate(switches.pump ? world.time * 4.5 : 0);
    ctx.strokeStyle = "#8bc3d9";
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(-16, 0);
    ctx.lineTo(16, 0);
    ctx.moveTo(0, -16);
    ctx.lineTo(0, 16);
    ctx.stroke();
    ctx.restore();
  } else if (zone.id === "workshop") {
    ctx.fillStyle = "#5c4a38";
    ctx.fillRect(x + 22, y + 20, 82, 38);
    ctx.fillStyle = "#d99d3b";
    ctx.beginPath();
    ctx.arc(x + 138, y + 39, 17, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#2b241c";
    ctx.beginPath();
    ctx.arc(x + 138, y + 39, 7, 0, Math.PI * 2);
    ctx.fill();
    if (craftJob) {
      ctx.fillStyle = "#191713";
      ctx.fillRect(x + 22, y - 14, zone.w - 44, 8);
      ctx.fillStyle = "#e2a743";
      ctx.fillRect(x + 22, y - 14, (zone.w - 44) * Math.min(1, craftJob.progress), 8);
    }
  } else if (zone.id === "depot") {
    ctx.fillStyle = "#85663f";
    ctx.fillRect(x + 20, y + 18, 36, 32);
    ctx.fillRect(x + 64, y + 22, 36, 28);
    ctx.fillStyle = "#5f705b";
    ctx.fillRect(x + 108, y + 18, 42, 32);
  }

  ctx.fillStyle = "rgba(22, 20, 16, 0.88)";
  drawRoundedRect(ctx, zone.x - zone.w / 2 + 6, y + zone.h - 36, zone.w - 12, 30, 5);
  ctx.fill();

  ctx.fillStyle = "#f4eee2";
  ctx.font = "bold 12px sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(zone.title, zone.x, y + zone.h - 21);

  ctx.fillStyle = badgeColor;
  ctx.font = "bold 10px monospace";
  ctx.fillText(statusBadge, zone.x, y + zone.h - 9);
}

function drawCharacterSprite(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  facing: number,
  walkCycle: number,
  coatColor: string,
  hatColor: string,
  hairColor: string,
  label: string,
  isPlayer = false,
  carryItem: NpcEntity["carryItem"] | "cable" = "none",
  happiness = 100,
  hp = 100,
  maxHp = 100,
  alive = true,
  hurtTimer = 0,
  hasSword = false,
): void {
  if (!alive) {
    ctx.fillStyle = "rgba(125, 16, 20, 0.55)";
    ctx.beginPath();
    ctx.ellipse(x, y + 6, 19, 10, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = coatColor;
    drawRoundedRect(ctx, x - 14, y - 2, 22, 11, 5);
    ctx.fill();
    ctx.fillStyle = "#d9c2a6";
    ctx.beginPath();
    ctx.arc(x + 11, y + 2, 5.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#ff857d";
    ctx.font = "bold 10px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(`☠ ${label}`, x, y - 10);
    return;
  }

  const bob = Math.abs(Math.sin(walkCycle)) * 2.5;
  const stride = Math.sin(walkCycle) * 5;
  const armSwing = Math.cos(walkCycle) * 4;

  ctx.fillStyle = "rgba(0,0,0,0.42)";
  ctx.beginPath();
  ctx.ellipse(x, y + 16, 13, 6, 0, 0, Math.PI * 2);
  ctx.fill();

  if (hurtTimer > 0) {
    ctx.fillStyle = "rgba(255, 68, 60, 0.5)";
    ctx.beginPath();
    ctx.arc(x, y + 2, 20, 0, Math.PI * 2);
    ctx.fill();
  }

  if (isPlayer) {
    ctx.strokeStyle = "rgba(226, 167, 67, 0.8)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(x, y + 16, 19, 9, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  ctx.fillStyle = "#1b1814";
  ctx.beginPath();
  ctx.arc(x - 4.5 + stride * 0.45, y + 13, 3.8, 0, Math.PI * 2);
  ctx.arc(x + 4.5 - stride * 0.45, y + 13, 3.8, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = coatColor;
  drawRoundedRect(ctx, x - 9, y - 5 - bob, 18, 16, 6);
  ctx.fill();

  ctx.fillStyle = coatColor;
  ctx.beginPath();
  ctx.arc(x - 10, y + 1 - bob + armSwing * 0.4, 3.5, 0, Math.PI * 2);
  ctx.arc(x + 10, y + 1 - bob - armSwing * 0.4, 3.5, 0, Math.PI * 2);
  ctx.fill();

  if (hasSword) {
    ctx.save();
    ctx.translate(x, y - bob);
    ctx.rotate(facing);
    ctx.strokeStyle = "#b8f4ff";
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(11, 2);
    ctx.lineTo(35, 2);
    ctx.stroke();
    ctx.strokeStyle = "#e2a743";
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(13, -4);
    ctx.lineTo(13, 8);
    ctx.stroke();
    ctx.restore();
  }

  if (carryItem === "cable") {
    ctx.fillStyle = "#d99d3b";
    ctx.strokeStyle = "#fae0aa";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(x + 11, y - 2 - bob, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else if (carryItem === "crate") {
    ctx.fillStyle = "#b08448";
    ctx.fillRect(x + 8, y - 4 - bob, 10, 10);
  } else if (carryItem === "bucket") {
    ctx.fillStyle = "#5ea4bf";
    ctx.beginPath();
    ctx.arc(x + 11, y + 3 - bob, 4.5, 0, Math.PI * 2);
    ctx.fill();
  } else if (carryItem === "soup") {
    ctx.fillStyle = "#e08743";
    ctx.beginPath();
    ctx.arc(x + 11, y + 2 - bob, 4.5, 0, Math.PI * 2);
    ctx.fill();
  } else if (carryItem === "wrench") {
    ctx.strokeStyle = "#d5d0c4";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(x + 9, y + 2 - bob);
    ctx.lineTo(x + 16, y - 4 - bob);
    ctx.stroke();
  }

  ctx.fillStyle = "#ecd0b0";
  ctx.beginPath();
  ctx.arc(x, y - 10 - bob, 6.8, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = hairColor;
  ctx.beginPath();
  ctx.arc(x - Math.cos(facing) * 2, y - 12 - bob, 5.8, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = hatColor;
  ctx.beginPath();
  ctx.ellipse(x + Math.cos(facing) * 1.5, y - 14 - bob, 7.6, 5.2, 0, 0, Math.PI * 2);
  ctx.fill();

  if (hp < maxHp) {
    const ratio = Math.max(0, hp / maxHp);
    ctx.fillStyle = "#1a1412";
    ctx.fillRect(x - 16, y - 24 - bob, 32, 4);
    ctx.fillStyle = ratio > 0.5 ? "#7ec262" : ratio > 0.25 ? "#e2a743" : "#e24d42";
    ctx.fillRect(x - 16, y - 24 - bob, 32 * ratio, 4);
  }

  const moodTag = isPlayer ? "" : happiness >= 70 ? " 😊" : happiness < 45 ? " 🥶" : "";
  ctx.fillStyle = isPlayer ? "#fae0aa" : "rgba(244, 236, 222, 0.9)";
  ctx.font = isPlayer ? "bold 11px sans-serif" : "10px sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(label + moodTag, x, y - (hp < maxHp ? 29 : 24) - bob);
}

function drawBugSprite(ctx: CanvasRenderingContext2D, bug: BugEntity): void {
  const scale = bug.isBoss ? 1.45 : 1.0;
  ctx.save();
  ctx.translate(bug.x, bug.y);

  ctx.fillStyle = "rgba(0,0,0,0.45)";
  ctx.beginPath();
  ctx.ellipse(0, 10 * scale, 14 * scale, 7 * scale, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.save();
  ctx.rotate(bug.facing);

  // Scuttling legs
  ctx.strokeStyle = bug.hurtTimer > 0 ? "#ffffff" : "#401818";
  ctx.lineWidth = 2.4 * scale;
  for (let side = -1; side <= 1; side += 2) {
    for (let j = -1; j <= 1; j += 1) {
      const kick = Math.sin(bug.legCycle + j * 1.7 + side) * 4 * scale;
      ctx.beginPath();
      ctx.moveTo(j * 6 * scale, side * 6 * scale);
      ctx.lineTo(j * 7 * scale + kick, side * 16 * scale);
      ctx.stroke();
    }
  }

  // Mandibles
  ctx.strokeStyle = "#e0c29e";
  ctx.lineWidth = 2.2 * scale;
  ctx.beginPath();
  ctx.moveTo(10 * scale, -4 * scale);
  ctx.lineTo(18 * scale, -2 * scale);
  ctx.moveTo(10 * scale, 4 * scale);
  ctx.lineTo(18 * scale, 2 * scale);
  ctx.stroke();

  // Carapace
  ctx.fillStyle = bug.hurtTimer > 0 ? "#ff9b8f" : bug.isBoss ? "#5e1524" : "#3a1b19";
  ctx.strokeStyle = bug.isBoss ? "#ff6852" : "#78312c";
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.ellipse(-2 * scale, 0, 13 * scale, 9 * scale, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Glowing eyes
  ctx.fillStyle = "#ff4a3d";
  ctx.beginPath();
  ctx.arc(8 * scale, -3.5 * scale, 2.3 * scale, 0, Math.PI * 2);
  ctx.arc(8 * scale, 3.5 * scale, 2.3 * scale, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();

  if (bug.hp < bug.maxHp || bug.isBoss) {
    const ratio = Math.max(0, bug.hp / bug.maxHp);
    ctx.fillStyle = "#181010";
    ctx.fillRect(-16 * scale, -18 * scale, 32 * scale, 4);
    ctx.fillStyle = bug.isBoss ? "#ff5244" : "#e87846";
    ctx.fillRect(-16 * scale, -18 * scale, 32 * scale * ratio, 4);
  }
  ctx.restore();
}

function drawPlayerSlashArc(ctx: CanvasRenderingContext2D, player: PlayerEntity): void {
  if (player.slashTimer <= 0) return;
  const alpha = Math.min(1, player.slashTimer / 0.22);
  ctx.save();
  ctx.translate(player.x, player.y);
  ctx.strokeStyle = `rgba(175, 245, 255, ${alpha * 0.9})`;
  ctx.lineWidth = 10 * alpha + 2;
  ctx.beginPath();
  ctx.arc(0, 0, 86, player.slashAngle - 1.15, player.slashAngle + 1.15);
  ctx.stroke();

  ctx.strokeStyle = `rgba(255, 224, 128, ${alpha})`;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(0, 0, 96, player.slashAngle - 1.0, player.slashAngle + 1.0);
  ctx.stroke();
  ctx.restore();
}

function drawFuneralGraveyard(ctx: CanvasRenderingContext2D, world: WorldState): void {
  ctx.fillStyle = "#161616";
  ctx.fillRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);

  // Misty hillside patches
  for (let i = 0; i < 14; i += 1) {
    const px = 160 + i * 125;
    const py = 200 + ((i * 197) % 820);
    const grad = ctx.createRadialGradient(px, py, 20, px, py, 190);
    grad.addColorStop(0, "rgba(48, 48, 48, 0.28)");
    grad.addColorStop(1, "rgba(22, 22, 22, 0)");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(px, py, 190, 0, Math.PI * 2);
    ctx.fill();
  }

  // Winding wet dirt cemetery avenue
  ctx.strokeStyle = "#262626";
  ctx.lineWidth = 110;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(220, 260);
  ctx.bezierCurveTo(640, 420, 1080, 620, 1620, 940);
  ctx.stroke();

  ctx.strokeStyle = "#323232";
  ctx.lineWidth = 2;
  ctx.setLineDash([12, 16]);
  ctx.beginPath();
  ctx.moveTo(220, 260);
  ctx.bezierCurveTo(640, 420, 1080, 620, 1620, 940);
  ctx.stroke();
  ctx.setLineDash([]);

  // Leafless somber trees flanking the graveyard
  for (const tree of TREES) {
    ctx.fillStyle = "#0e0e0e";
    ctx.beginPath();
    ctx.ellipse(tree.x + 8, tree.y + 12, tree.r * 0.9, tree.r * 0.55, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#2d2d2d";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(tree.x, tree.y + 10);
    ctx.lineTo(tree.x, tree.y - tree.r * 0.85);
    ctx.moveTo(tree.x, tree.y - tree.r * 0.3);
    ctx.lineTo(tree.x - tree.r * 0.45, tree.y - tree.r * 0.72);
    ctx.moveTo(tree.x, tree.y - tree.r * 0.45);
    ctx.lineTo(tree.x + tree.r * 0.42, tree.y - tree.r * 0.82);
    ctx.stroke();
  }

  // Named grave mounds & flickering memorial candles
  world.graves.forEach((grave, idx) => {
    const gx = grave.x;
    const gy = grave.y;
    const flicker = 0.86 + Math.sin(world.time * 10 + idx * 2.1) * 0.14;

    // Fresh soil mound
    ctx.fillStyle = "#101010";
    ctx.beginPath();
    ctx.ellipse(gx, gy + 18, 34, 14, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#2c2c2c";
    ctx.beginPath();
    ctx.ellipse(gx, gy + 14, 28, 11, 0, 0, Math.PI * 2);
    ctx.fill();

    // Cross or engineer monument
    ctx.strokeStyle = grave.isHero ? "#c8c8c8" : "#8f8f8f";
    ctx.lineWidth = grave.isHero ? 5 : 4;
    ctx.beginPath();
    ctx.moveTo(gx, gy + 10);
    ctx.lineTo(gx, gy - 42);
    ctx.moveTo(gx - 15, gy - 26);
    ctx.lineTo(gx + 15, gy - 26);
    ctx.stroke();

    if (grave.isHero) {
      // Helmet resting at the base of the cross
      ctx.fillStyle = "#9e9e9e";
      ctx.beginPath();
      ctx.arc(gx - 16, gy + 12, 6.5, Math.PI, 0);
      ctx.fill();
    }

    // Candle glow halo
    const glow = ctx.createRadialGradient(gx + 22, gy + 16, 2, gx + 22, gy + 16, 56 * flicker);
    glow.addColorStop(0, "rgba(255, 255, 255, 0.42)");
    glow.addColorStop(0.45, "rgba(210, 210, 210, 0.14)");
    glow.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(gx + 22, gy + 16, 56 * flicker, 0, Math.PI * 2);
    ctx.fill();

    // Candle body & flame
    ctx.fillStyle = "#dcdcdc";
    ctx.fillRect(gx + 20, gy + 13, 4, 7);
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(gx + 22, gy + 11, 2.3 * flicker, 0, Math.PI * 2);
    ctx.fill();

    // Plaque with name & role
    ctx.fillStyle = "rgba(12, 12, 12, 0.88)";
    ctx.strokeStyle = "#525252";
    ctx.lineWidth = 1.2;
    drawRoundedRect(ctx, gx - 68, gy + 30, 136, 32, 5);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = "#f2f2f2";
    ctx.font = "bold 12px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(grave.name, gx, gy + 44);
    ctx.fillStyle = "#a6a6a6";
    ctx.font = "10px monospace";
    ctx.fillText(grave.role, gx, gy + 57);
  });
}

function drawPlayerFlashlight(ctx: CanvasRenderingContext2D, player: PlayerEntity): void {
  ctx.save();
  ctx.translate(player.x, player.y);
  ctx.rotate(player.facing);
  const grad = ctx.createRadialGradient(8, 0, 8, 95, 0, 175);
  grad.addColorStop(0, "rgba(255, 235, 175, 0.24)");
  grad.addColorStop(1, "rgba(255, 235, 175, 0)");
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(6, -6);
  ctx.lineTo(190, -78);
  ctx.arc(0, 0, 200, -0.39, 0.39);
  ctx.lineTo(6, 6);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawNpcBubble(ctx: CanvasRenderingContext2D, npc: NpcEntity): void {
  if (!npc.bubbleText) return;
  ctx.font = "11px sans-serif";
  const w = ctx.measureText(npc.bubbleText).width + 14;
  const bx = npc.x - w / 2;
  const by = npc.y - 54;
  ctx.fillStyle = "rgba(27, 25, 21, 0.94)";
  ctx.strokeStyle = "#7a6d56";
  ctx.lineWidth = 1.2;
  drawRoundedRect(ctx, bx, by, w, 20, 6);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = "#f4eee2";
  ctx.textAlign = "center";
  ctx.fillText(npc.bubbleText, npc.x, by + 13.5);
}

function drawExplosions(ctx: CanvasRenderingContext2D, world: WorldState): void {
  for (const ex of world.explosions) {
    const t = Math.min(1, ex.life / ex.maxLife);
    const radius = ex.maxRadius * Math.sin(t * Math.PI * 0.65);

    ctx.strokeStyle =
      ex.kind === "blast"
        ? `rgba(255, 196, 86, ${(1 - t) * 0.9})`
        : `rgba(255, 224, 125, ${(1 - t) * 0.85})`;
    ctx.lineWidth = ex.kind === "blast" ? 5 * (1 - t) + 1 : 2.5 * (1 - t) + 1;
    ctx.beginPath();
    ctx.arc(ex.x, ex.y, radius, 0, Math.PI * 2);
    ctx.stroke();

    if (t < 0.6) {
      const coreR = radius * 0.58 * (1 - t / 0.6);
      const grad = ctx.createRadialGradient(ex.x, ex.y, 2, ex.x, ex.y, Math.max(4, coreR));
      grad.addColorStop(0, "rgba(255, 250, 210, 0.95)");
      grad.addColorStop(0.5, ex.kind === "blast" ? "rgba(235, 92, 42, 0.85)" : "rgba(245, 185, 66, 0.8)");
      grad.addColorStop(1, "rgba(235, 92, 42, 0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(ex.x, ex.y, Math.max(4, coreR), 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = ex.kind === "blast" ? `rgba(255, 175, 145, ${1 - t})` : `rgba(255, 228, 145, ${1 - t})`;
    ctx.font = ex.kind === "blast" ? "bold 15px sans-serif" : "bold 12px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(ex.label, ex.x, ex.y - 26 - t * 34);
  }
}

function drawHazardBanner(ctx: CanvasRenderingContext2D, world: WorldState): void {
  const h = world.hazard;
  if (!h) return;
  const ratio = Math.max(0, Math.min(1, h.timer / h.maxTimer));
  const pulse = 0.6 + 0.4 * Math.sin(world.time * 10);
  ctx.strokeStyle = `rgba(255, 118, 72, ${pulse})`;
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  ctx.arc(h.x, h.y, 44 + Math.sin(world.time * 8) * 4, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = "rgba(38, 18, 15, 0.94)";
  drawRoundedRect(ctx, h.x - 86, h.y - 78, 172, 28, 6);
  ctx.fill();
  ctx.fillStyle = "#ffb89e";
  ctx.font = "bold 11px sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(`🔥 ${h.title} (${Math.ceil(h.timer)}с)`, h.x, h.y - 61);
  ctx.fillStyle = "#2b1410";
  ctx.fillRect(h.x - 76, h.y - 56, 152, 4);
  ctx.fillStyle = "#ef6c48";
  ctx.fillRect(h.x - 76, h.y - 56, 152 * ratio, 4);
}

function drawCallouts(ctx: CanvasRenderingContext2D, world: WorldState): void {
  for (const c of world.callouts) {
    const alpha = Math.max(0, 1 - c.life / c.maxLife);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = c.color;
    ctx.font = "bold 13px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(c.text, c.x, c.y);
  }
  ctx.globalAlpha = 1;
}

function drawInteractionPrompt(ctx: CanvasRenderingContext2D, world: WorldState, game: LiveGame): void {
  const target = world.nearestTarget;
  if (!target) return;

  let text = "";
  let tx = 0;
  let ty = 0;
  if (target.kind === "hazard") {
    tx = target.hazard.x;
    ty = target.hazard.y - 90;
    text = `[E] Устранить аварию!`;
  } else if (target.kind === "building") {
    tx = target.zone.x;
    ty = target.zone.y - target.zone.h / 2 - 18;
    if (target.zone.id === "canteen") {
      text = `[E] Подать ужин жителям (+счастье)`;
    } else if (
      target.zone.id === "depot" &&
      world.player.carrying === "none" &&
      game.state.assets.branchDamaged &&
      game.liveCable >= 1 &&
      game.liveParts >= 0.5
    ) {
      text = `[E] Взять катушку кабеля / Наряд`;
    } else {
      text = `[E] Открыть: ${target.zone.title}`;
    }
  } else if (target.kind === "switch") {
    tx = target.pole.x;
    ty = target.pole.y - 30;
    const broken = target.pole.id === "branch" && game.state.assets.branchDamaged;
    text = broken
      ? world.player.carrying === "cable" || (game.liveCable >= 1 && game.liveParts >= 0.5)
        ? `[E] Починить обрыв кабеля!`
        : `[E] Обрыв! Скрафти 1 кабель и 0,5 запч. в Цеху`
      : `[E] Переключить: ${target.pole.label}`;
  } else {
    tx = target.npc.x;
    ty = target.npc.y - 42;
    text = `[E] Поговорить: ${target.npc.name}`;
  }

  ctx.font = "bold 12px sans-serif";
  const w = ctx.measureText(text).width + 20;
  const rx = Math.max(8, Math.min(WORLD_WIDTH - w - 8, tx - w / 2));
  const ry = Math.max(8, ty - 14);

  ctx.fillStyle = "rgba(27, 25, 21, 0.96)";
  ctx.strokeStyle = "#e2a743";
  ctx.lineWidth = 1.6;
  drawRoundedRect(ctx, rx, ry, w, 26, 6);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = "#fae1ae";
  ctx.textAlign = "center";
  ctx.fillText(text, rx + w / 2, ry + 17);
}

function drawTargetMarker(ctx: CanvasRenderingContext2D, player: PlayerEntity, time: number): void {
  if (!player.target) return;
  const r = 9 + Math.sin(time * 8) * 2.5;
  ctx.strokeStyle = "rgba(226, 167, 67, 0.85)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(player.target.x, player.target.y, r, 0, Math.PI * 2);
  ctx.stroke();
}

function drawMinimap(ctx: CanvasRenderingContext2D, world: WorldState, game: LiveGame): void {
  const mw = 162;
  const mh = 108;
  const mx = VIEW_WIDTH - mw - 14;
  const my = VIEW_HEIGHT - mh - 64;
  const sx = mw / WORLD_WIDTH;
  const sy = mh / WORLD_HEIGHT;

  ctx.save();
  ctx.fillStyle = "rgba(20, 19, 16, 0.88)";
  ctx.strokeStyle = "#4d4639";
  ctx.lineWidth = 1.5;
  drawRoundedRect(ctx, mx, my, mw, mh, 7);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = "#264e62";
  ctx.fillRect(mx + 1570 * sx, my + 2, 225 * sx, mh - 4);

  for (const b of BUILDING_ZONES) {
    ctx.fillStyle = b.id === "blocks" && game.state.assets.branchDamaged ? "#d45c43" : "#807560";
    ctx.fillRect(mx + (b.x - b.w / 2) * sx, my + (b.y - b.h / 2) * sy, b.w * sx, b.h * sy);
  }

  for (const n of world.npcs) {
    ctx.fillStyle = n.alive ? "#a3c987" : "#5a544a";
    ctx.beginPath();
    ctx.arc(mx + n.x * sx, my + n.y * sy, 2, 0, Math.PI * 2);
    ctx.fill();
  }

  if (!world.swordPedestal.taken) {
    ctx.fillStyle = "#9ef2ff";
    ctx.fillRect(mx + world.swordPedestal.x * sx - 2, my + world.swordPedestal.y * sy - 2, 4, 4);
  }

  for (const bug of world.bugs) {
    ctx.fillStyle = "#ff453a";
    ctx.beginPath();
    ctx.arc(mx + bug.x * sx, my + bug.y * sy, bug.isBoss ? 3.4 : 2.3, 0, Math.PI * 2);
    ctx.fill();
  }

  if (world.hazard) {
    ctx.fillStyle = "#ff5c38";
    ctx.beginPath();
    ctx.arc(mx + world.hazard.x * sx, my + world.hazard.y * sy, 4.5, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = "#ffd16b";
  ctx.beginPath();
  ctx.arc(mx + world.player.x * sx, my + world.player.y * sy, 3.5, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = "rgba(244, 238, 226, 0.55)";
  ctx.lineWidth = 1;
  ctx.strokeRect(
    mx + world.camera.x * sx,
    my + world.camera.y * sy,
    VIEW_WIDTH * sx,
    VIEW_HEIGHT * sy,
  );
  ctx.restore();
}

export function renderWorldCanvas(
  ctx: CanvasRenderingContext2D,
  world: WorldState,
  game: LiveGame,
): void {
  const event = getShiftEvent(Math.min(game.state.completedShifts, 1));
  const { allocation } = getLiveAllocation(game);
  const residentialPowered = game.switches.residential && allocation.residential >= 2.5;

  ctx.save();
  ctx.clearRect(0, 0, VIEW_WIDTH, VIEW_HEIGHT);

  const shakeX = world.shakeTimer > 0 ? (Math.random() - 0.5) * world.shakeIntensity * 2 : 0;
  const shakeY = world.shakeTimer > 0 ? (Math.random() - 0.5) * world.shakeIntensity * 2 : 0;
  ctx.translate(-world.camera.x + shakeX, -world.camera.y + shakeY);

  if (game.phase === "funeral") {
    drawFuneralGraveyard(ctx, world);
    for (const p of world.particles) {
      if (p.kind !== "rain") continue;
      ctx.globalAlpha = Math.max(0, 1 - p.life / p.maxLife);
      ctx.strokeStyle = p.color;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x - 4, p.y + 14);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.restore();

    const vig = ctx.createRadialGradient(
      VIEW_WIDTH / 2,
      VIEW_HEIGHT / 2,
      180,
      VIEW_WIDTH / 2,
      VIEW_HEIGHT / 2,
      VIEW_WIDTH * 0.65,
    );
    vig.addColorStop(0, "rgba(0, 0, 0, 0)");
    vig.addColorStop(1, "rgba(0, 0, 0, 0.72)");
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, VIEW_WIDTH, VIEW_HEIGHT);

    if (world.funeralTimer < 2.2) {
      const fadeIn = Math.max(0, 1 - world.funeralTimer / 2.2);
      ctx.fillStyle = `rgba(0, 0, 0, ${fadeIn.toFixed(3)})`;
      ctx.fillRect(0, 0, VIEW_WIDTH, VIEW_HEIGHT);
    }
    return;
  }

  drawTerrainAndRiver(ctx, event.shiftNumber, world.time);
  drawScorchDecals(ctx, world);
  drawBloodDecals(ctx, world);
  drawCables(ctx, game, world.time);
  drawTreesAndLamps(ctx, residentialPowered, world.time);
  drawSwitchPoles(ctx, game, world);
  drawPickups(ctx, game, world.time);
  drawSwordPedestal(ctx, world);

  for (const zone of BUILDING_ZONES) {
    drawBuilding(ctx, zone, game, world);
  }

  if (world.player.hp > 0) {
    drawPlayerFlashlight(ctx, world.player);
    drawTargetMarker(ctx, world.player, world.time);
  }

  const actors: Array<{ y: number; draw: () => void }> = world.npcs.map((npc) => ({
    y: npc.alive ? npc.y : npc.y - 1000,
    draw: () => {
      drawCharacterSprite(
        ctx,
        npc.x,
        npc.y,
        npc.facing,
        npc.walkCycle,
        npc.color,
        npc.hatColor,
        npc.hairColor,
        npc.name,
        false,
        npc.carryItem,
        npc.happiness,
        npc.hp,
        npc.maxHp,
        npc.alive,
        npc.hurtTimer,
        false,
      );
      if (npc.alive) drawNpcBubble(ctx, npc);
    },
  }));
  for (const bug of world.bugs) {
    actors.push({
      y: bug.y,
      draw: () => drawBugSprite(ctx, bug),
    });
  }
  actors.push({
    y: world.player.hp > 0 ? world.player.y : world.player.y - 1000,
    draw: () =>
      drawCharacterSprite(
        ctx,
        world.player.x,
        world.player.y,
        world.player.facing,
        world.player.walkCycle,
        "#3f7556",
        "#e2a743",
        "#2d241d",
        world.player.carrying === "cable" ? "Вы [кабель]" : "Вы (Инженер)",
        true,
        world.player.carrying === "cable" ? "cable" : "none",
        100,
        world.player.hp,
        world.player.maxHp,
        world.player.hp > 0,
        world.player.hurtTimer,
        world.player.hasSword && world.player.hp > 0,
      ),
  });
  actors.sort((a, b) => a.y - b.y);
  for (const actor of actors) actor.draw();
  drawPlayerSlashArc(ctx, world.player);

  for (const p of world.particles) {
    const alpha = Math.max(0, 1 - p.life / p.maxLife);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = p.color;
    if (p.kind === "rain") {
      ctx.strokeStyle = p.color;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x - 4, p.y + 12);
      ctx.stroke();
    } else if (p.kind === "ripple") {
      ctx.strokeStyle = p.color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(p.x - 6, p.y);
      ctx.lineTo(p.x + 6, p.y);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;

  drawExplosions(ctx, world);
  drawHazardBanner(ctx, world);
  drawCallouts(ctx, world);
  if (world.player.hp > 0) drawInteractionPrompt(ctx, world, game);

  ctx.restore();

  // Atmospheric storm dim + lightning flash
  const stormShade = event.shiftNumber >= 2 ? 0.22 : 0.1;
  ctx.fillStyle = `rgba(10, 14, 18, ${stormShade})`;
  ctx.fillRect(0, 0, VIEW_WIDTH, VIEW_HEIGHT);
  if (game.lightningAlpha > 0.01) {
    ctx.fillStyle = `rgba(228, 240, 255, ${game.lightningAlpha})`;
    ctx.fillRect(0, 0, VIEW_WIDTH, VIEW_HEIGHT);
  }
  if (world.player.hurtTimer > 0) {
    ctx.fillStyle = `rgba(180, 22, 22, ${Math.min(0.4, world.player.hurtTimer * 1.4)})`;
    ctx.fillRect(0, 0, VIEW_WIDTH, VIEW_HEIGHT);
  }

  if (game.phase === "funeral_fade") {
    const fadeOut = Math.min(1, world.funeralTimer / 2.2);
    ctx.fillStyle = `rgba(0, 0, 0, ${fadeOut.toFixed(3)})`;
    ctx.fillRect(0, 0, VIEW_WIDTH, VIEW_HEIGHT);
    return;
  }

  drawMinimap(ctx, world, game);
}
