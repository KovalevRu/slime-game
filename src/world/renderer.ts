import { getShiftEvent } from "../domain/mission.ts";
import { getSolarEnergy } from "../domain/model.ts";
import {
  BUILD_SLOTS,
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
  type BuildSlot,
  type BuildingZone,
  type NpcEntity,
  type Vec2,
  type WorldSnapshot,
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

function drawCables(ctx: CanvasRenderingContext2D, snapshot: WorldSnapshot, time: number): void {
  const { state, switches, batteryMode, allocation, overloaded } = snapshot;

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

function drawSwitchPoles(ctx: CanvasRenderingContext2D, snapshot: WorldSnapshot, world: WorldState): void {
  for (const pole of SWITCH_POLES) {
    const broken = pole.id === "branch" && snapshot.state.assets.branchDamaged;
    const on = !broken && snapshot.switches[pole.id];
    const isHovered = world.hoveredPoleId === pole.id;

    ctx.fillStyle = "#24211b";
    ctx.strokeStyle = isHovered ? "#f5c25b" : broken ? "#d96245" : on ? "#84ab67" : "#706a5d";
    ctx.lineWidth = isHovered ? 3.2 : 2;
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

function drawBuilding(
  ctx: CanvasRenderingContext2D,
  zone: BuildingZone,
  snapshot: WorldSnapshot,
  world: WorldState,
): void {
  const { state, switches, batteryMode, craftProgress, allocation, overloaded, dieselLoad } = snapshot;
  const x = zone.x - zone.w / 2;
  const y = zone.y - zone.h / 2;
  const isHovered = zone.station !== null && world.hoveredZoneId === zone.id;

  ctx.fillStyle = "rgba(18, 16, 12, 0.48)";
  drawRoundedRect(ctx, x - 6, y - 4, zone.w + 14, zone.h + 16, 12);
  ctx.fill();

  let border = "#635a4a";
  let roofFill = "#353129";
  let statusBadge = "";
  let badgeColor = "#e8dfc8";

  if (zone.id === "diesel") {
    const fault = world.faultZones.diesel;
    if (state.assets.dieselDamaged || fault === "fire" || fault === "broken") {
      border = "#e85438";
      roofFill = "#4a221c";
      statusBadge = state.assets.dieselDamaged ? "ВЗОРВАН" : "ПЕРЕГРЕВ!";
      badgeColor = "#ffb8a6";
    } else {
      border = state.fuel > 0.01 ? "#88ab6e" : "#d96245";
      roofFill = "#40392e";
      statusBadge = state.fuel > 0.01 ? `x=${dieselLoad.toFixed(2)} · 01 Ломаные` : "НЕТ ТОПЛИВА";
    }
  } else if (zone.id === "solar") {
    border = "#6990a3";
    roofFill = "#2b3338";
    const sVal = snapshot.solarEnergy ?? getSolarEnergy(state);
    statusBadge = `+${sVal.toFixed(2)}${state.assets.inverterUpgraded ? " инв+" : ""}`;
  } else if (zone.id === "battery") {
    if (state.assets.batteryDamaged || world.faultZones.battery) {
      border = "#e85438";
      roofFill = "#47241d";
      statusBadge = "ПРОБОЙ БАТАРЕИ";
      badgeColor = "#ffb8a6";
    } else {
      border = batteryMode === "charge" ? "#84ab67" : batteryMode === "discharge" ? "#e2a743" : "#6e6858";
      roofFill = "#323029";
      statusBadge = `${state.batteryCharge.toFixed(2)}/${state.batteryCapacity.toFixed(1)}`;
    }
  } else if (zone.id === "canteen") {
    border = "#6b6254";
    roofFill = "#473729";
    statusBadge = "Жилая зона";
    badgeColor = "#c8bea8";
  } else if (zone.id === "substation") {
    const hasFault = overloaded || world.blackout || state.assets.substationDamaged || Boolean(world.faultZones.substation);
    border = hasFault ? "#e86343" : "#d99d3b";
    roofFill = hasFault ? "#45241e" : "#38342b";
    statusBadge = world.blackout
      ? "БЛЭКАУТ!"
      : world.faultZones.substation === "fire"
        ? "ТРАНСФОРМАТОР ГОРИТ!"
        : state.assets.substationDamaged
          ? "ШИНА ПОВРЕЖДЕНА"
          : overloaded
            ? "ПЕРЕГРУЗКА!"
            : "02 ККТ · Подстанция";
    if (hasFault) badgeColor = "#ffb8a6";
  } else if (zone.id === "residential") {
    const pwr = allocation.residential;
    const on = switches.residential && !world.blackout;
    const trBroken = state.assets.residentialDamaged;
    border = trBroken ? "#e85438" : !on ? "#635e54" : pwr < 3 ? "#d99d3b" : "#84ab67";
    roofFill = trBroken ? "#45241e" : !on ? "#2b2823" : "#3a4031";
    statusBadge = world.blackout
      ? "ОБЕСТОЧЕНО"
      : trBroken
        ? "ТРАНСФОРМ. СГОРЕЛ"
        : !on
          ? "Отключён"
          : `Свет ${pwr.toFixed(2)} кВт`;
    badgeColor = trBroken || !on ? "#ffbeb0" : pwr < 3 ? "#f5cf87" : "#d5ebc4";
  } else if (zone.id === "pump") {
    const on = switches.pump && !state.assets.pumpDamaged && !world.blackout;
    if (state.assets.pumpDamaged || world.faultZones.pump === "broken") {
      border = "#e85438";
      roofFill = "#45241e";
      statusBadge = "НАСОС СГОРЕЛ";
      badgeColor = "#ffb8a6";
    } else {
      border = !on ? "#635e54" : "#5e93a8";
      roofFill = "#2a373d";
      statusBadge = !on ? "Насос остановлен" : `Вода ${state.water.toFixed(2)}`;
    }
  } else if (zone.id === "workshop") {
    const on = switches.workshop && !state.assets.workshopDamaged && !world.blackout;
    if (state.assets.workshopDamaged || world.faultZones.workshop) {
      border = "#e85438";
      roofFill = "#45241e";
      statusBadge = "СТАНОК СЛОМАН";
      badgeColor = "#ffb8a6";
    } else {
      border = !on ? "#635e54" : craftProgress !== null ? "#84ab67" : "#d99d3b";
      roofFill = "#3b3229";
      statusBadge = !on ? "Остановлена" : craftProgress !== null ? "План задан · 03" : "03 Симплекс";
    }
  } else if (zone.id === "blocks") {
    const damaged = state.assets.branchDamaged;
    const shorted = world.faultZones.blocks === "short";
    const powered = !damaged && !world.blackout && switches.branch && switches.residential && allocation.residential >= 3;
    border = shorted || damaged ? "#d45c43" : powered ? "#84ab67" : "#d99d3b";
    roofFill = shorted || damaged ? "#422722" : powered ? "#3a4031" : "#3d3323";
    statusBadge = shorted ? "КОРОТКОЕ ЗАМЫКАНИЕ" : damaged ? "ОБРЫВ ЛИНИИ" : world.blackout ? "БЛЭКАУТ" : powered ? "Свет есть!" : "Рубильник выкл";
    badgeColor = shorted || damaged || world.blackout ? "#ffbeb0" : powered ? "#d5ebc4" : "#f5cf87";
  } else if (zone.id === "depot") {
    border = state.cable >= 1 && state.parts >= 0.5 ? "#84ab67" : "#786e5c";
    roofFill = "#383229";
    statusBadge = `04 Беллман · К:${state.cable.toFixed(1)} Д:${state.parts.toFixed(1)}`;
  }

  ctx.fillStyle = "#1f1c17";
  drawRoundedRect(ctx, x, y + 6, zone.w, zone.h, 8);
  ctx.fill();

  ctx.fillStyle = roofFill;
  ctx.strokeStyle = isHovered ? "#ffd67e" : border;
  ctx.lineWidth = isHovered ? 3.5 : 2.2;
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
    ctx.rotate(world.time * (1.5 + dieselLoad * 6));
    ctx.strokeStyle = "#e2a743";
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
    const ratio = Math.max(0, Math.min(1, state.batteryCharge / state.batteryCapacity));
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
      !world.blackout &&
      (zone.id === "residential"
        ? switches.residential && allocation.residential >= 2.5
        : !state.assets.branchDamaged && switches.branch && switches.residential);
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
    const waterRatio = Math.max(0, Math.min(1, state.water / 5));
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
    if (craftProgress !== null) {
      ctx.fillStyle = "#191713";
      ctx.fillRect(x + 22, y - 14, zone.w - 44, 8);
      ctx.fillStyle = "#e2a743";
      ctx.fillRect(x + 22, y - 14, (zone.w - 44) * Math.min(1, craftProgress), 8);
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

function drawNpcSprite(ctx: CanvasRenderingContext2D, npc: NpcEntity, selected: boolean): void {
  const { x, y, facing, walkCycle, color, hatColor, hairColor, name, carryItem, happiness, alive } = npc;
  if (!alive) {
    ctx.save();
    ctx.fillStyle = "rgba(0,0,0,0.45)";
    ctx.beginPath();
    ctx.ellipse(x, y + 6, 18, 8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#5a544d";
    drawRoundedRect(ctx, x - 14, y - 3, 24, 12, 5);
    ctx.fill();
    ctx.fillStyle = "#c9b59d";
    ctx.beginPath();
    ctx.arc(x - 14, y + 3, 5.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#e85438";
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(x - 5, y - 16);
    ctx.lineTo(x + 5, y - 6);
    ctx.moveTo(x + 5, y - 16);
    ctx.lineTo(x - 5, y - 6);
    ctx.stroke();
    ctx.fillStyle = "#ffcabf";
    ctx.font = "bold 10px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(`✝ ${name}`, x, y - 22);
    ctx.restore();
    return;
  }
  const bob = Math.abs(Math.sin(walkCycle)) * 2.5;
  const stride = Math.sin(walkCycle) * 5;
  const armSwing = Math.cos(walkCycle) * 4;

  ctx.fillStyle = "rgba(0,0,0,0.42)";
  ctx.beginPath();
  ctx.ellipse(x, y + 16, 13, 6, 0, 0, Math.PI * 2);
  ctx.fill();

  if (selected) {
    ctx.strokeStyle = "rgba(226, 167, 67, 0.9)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(x, y + 16, 18, 8, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  ctx.fillStyle = "#1b1814";
  ctx.beginPath();
  ctx.arc(x - 4.5 + stride * 0.45, y + 13, 3.8, 0, Math.PI * 2);
  ctx.arc(x + 4.5 - stride * 0.45, y + 13, 3.8, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = color;
  drawRoundedRect(ctx, x - 9, y - 5 - bob, 18, 16, 6);
  ctx.fill();

  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x - 10, y + 1 - bob + armSwing * 0.4, 3.5, 0, Math.PI * 2);
  ctx.arc(x + 10, y + 1 - bob - armSwing * 0.4, 3.5, 0, Math.PI * 2);
  ctx.fill();

  if (carryItem === "crate") {
    ctx.fillStyle = "#b08448";
    ctx.fillRect(x + 8, y - 4 - bob, 10, 10);
  } else if (carryItem === "bucket") {
    ctx.fillStyle = "#5ea4bf";
    ctx.beginPath();
    ctx.arc(x + 11, y + 3 - bob, 4.5, 0, Math.PI * 2);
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

  const moodTag = happiness >= 70 ? " 😊" : happiness < 45 ? " ⚠" : "";
  ctx.fillStyle = "rgba(244, 236, 222, 0.92)";
  ctx.font = "10px sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(name + moodTag, x, y - 24 - bob);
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

function isSlotBuilt(slot: BuildSlot, snapshot: WorldSnapshot): boolean {
  const { assets } = snapshot.state;
  if (slot.id === "repair") return !assets.branchDamaged;
  if (slot.id === "inverter") return assets.inverterUpgraded;
  if (slot.id === "battery") return assets.batteryExpanded;
  if (slot.id === "greenhouse") return assets.greenhouseBuilt;
  return assets.purifierBuilt;
}

function drawBuildSlots(ctx: CanvasRenderingContext2D, snapshot: WorldSnapshot, world: WorldState): void {
  for (const slot of BUILD_SLOTS) {
    const built = isSlotBuilt(slot, snapshot);
    const staged = !built && snapshot.placedUpgrade === slot.id;
    const isTarget = !built && snapshot.placingUpgrade === slot.id;
    const isHovered = world.hoveredSlotId === slot.id;
    const x = slot.x - slot.w / 2;
    const y = slot.y - slot.h / 2;

    if (built || staged) {
      // Newly pulled power connection to grid
      ctx.save();
      ctx.lineCap = "round";
      ctx.strokeStyle = "#14120f";
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.moveTo(slot.cablePoints[0]!.x, slot.cablePoints[0]!.y);
      for (let i = 1; i < slot.cablePoints.length; i += 1) {
        ctx.lineTo(slot.cablePoints[i]!.x, slot.cablePoints[i]!.y);
      }
      ctx.stroke();

      ctx.strokeStyle = built ? "#84ab67" : "#e2a743";
      ctx.lineWidth = 3.5;
      ctx.stroke();
      ctx.restore();

      const pt = pointOnPath(slot.cablePoints, (world.time * 0.65) % 1);
      ctx.fillStyle = built ? "#d9f0be" : "#ffe8a3";
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 3.5, 0, Math.PI * 2);
      ctx.fill();

      // Constructed pad & module
      ctx.fillStyle = built ? "#263322" : "#382f1f";
      ctx.strokeStyle = built ? "#84ab67" : "#e2a743";
      ctx.lineWidth = 2.4;
      drawRoundedRect(ctx, x, y, slot.w, slot.h, 7);
      ctx.fill();
      ctx.stroke();

      if (slot.id === "inverter") {
        for (let i = 0; i < 3; i += 1) {
          ctx.fillStyle = "#33617a";
          ctx.strokeStyle = "#95c8e0";
          ctx.lineWidth = 1.2;
          ctx.fillRect(x + 14 + i * 36, y + 10, 28, 22);
          ctx.strokeRect(x + 14 + i * 36, y + 10, 28, 22);
        }
      } else if (slot.id === "battery") {
        for (let i = 0; i < 4; i += 1) {
          ctx.fillStyle = built ? "#7ca85f" : "#d99d3b";
          ctx.fillRect(x + 16 + i * 26, y + 12, 18, 20);
        }
      } else if (slot.id === "greenhouse") {
        ctx.fillStyle = built ? "#2e5734" : "#3a452b";
        ctx.strokeStyle = "#95d18c";
        ctx.lineWidth = 1.5;
        drawRoundedRect(ctx, x + 14, y + 8, slot.w - 28, 28, 4);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = "#8fd47e";
        for (let i = 0; i < 3; i += 1) {
          ctx.fillRect(x + 24 + i * 32, y + 16, 18, 12);
        }
      } else if (slot.id === "purifier") {
        ctx.fillStyle = "#264e66";
        ctx.strokeStyle = "#8bc5e0";
        ctx.lineWidth = 1.6;
        for (let i = 0; i < 2; i += 1) {
          ctx.beginPath();
          ctx.arc(x + 42 + i * 50, y + 22, 13, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      } else {
        ctx.strokeStyle = "#d9c298";
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(slot.x - 24, y + 32);
        ctx.lineTo(slot.x, y + 10);
        ctx.lineTo(slot.x + 24, y + 32);
        ctx.moveTo(slot.x - 16, y + 22);
        ctx.lineTo(slot.x + 16, y + 22);
        ctx.stroke();
      }

      ctx.fillStyle = "rgba(20, 19, 16, 0.9)";
      drawRoundedRect(ctx, x + 5, y + slot.h - 24, slot.w - 10, 20, 4);
      ctx.fill();
      ctx.fillStyle = built ? "#d5ebc4" : "#fae0aa";
      ctx.font = "bold 9px monospace";
      ctx.textAlign = "center";
      ctx.fillText(built ? `✓ ${slot.shortLabel}` : `✓ Смена 2: ${slot.shortLabel}`, slot.x, y + slot.h - 11);
      continue;
    }

    // Empty construction slot
    ctx.save();
    if (isTarget) {
      const pulse = 0.55 + 0.45 * Math.sin(world.time * 7);
      ctx.fillStyle = `rgba(226, 167, 67, ${0.14 + pulse * 0.14})`;
      drawRoundedRect(ctx, x - 6, y - 6, slot.w + 12, slot.h + 12, 10);
      ctx.fill();
    }
    ctx.fillStyle = isTarget ? "rgba(48, 38, 20, 0.88)" : "rgba(28, 26, 22, 0.72)";
    ctx.strokeStyle = isTarget ? "#ffd266" : isHovered ? "#d9b46c" : "#6b6252";
    ctx.lineWidth = isTarget ? 2.8 : 1.6;
    ctx.setLineDash(isTarget ? [7, 4] : [5, 5]);
    drawRoundedRect(ctx, x, y, slot.w, slot.h, 7);
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = isTarget ? "#ffe39c" : "#a69c88";
    ctx.font = "bold 10px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(isTarget ? "📍 КЛИК: ПОСТАВИТЬ" : "Стройплощадка", slot.x, slot.y - 3);
    ctx.font = "bold 9px monospace";
    ctx.fillStyle = isTarget ? "#fff1c7" : "#877e6d";
    ctx.fillText(slot.shortLabel, slot.x, slot.y + 13);
  }
}

function drawMinimap(ctx: CanvasRenderingContext2D, world: WorldState, snapshot: WorldSnapshot): void {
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
    ctx.fillStyle =
      b.id === "blocks" && snapshot.state.assets.branchDamaged
        ? "#d45c43"
        : b.station === null
          ? "#5e5648"
          : "#8a7e68";
    ctx.fillRect(mx + (b.x - b.w / 2) * sx, my + (b.y - b.h / 2) * sy, b.w * sx, b.h * sy);
  }

  for (const slot of BUILD_SLOTS) {
    const built = isSlotBuilt(slot, snapshot);
    const staged = !built && snapshot.placedUpgrade === slot.id;
    const isTarget = !built && snapshot.placingUpgrade === slot.id;
    ctx.fillStyle = built ? "#84ab67" : staged || isTarget ? "#e2a743" : "#4b4539";
    ctx.fillRect(mx + (slot.x - slot.w / 2) * sx, my + (slot.y - slot.h / 2) * sy, slot.w * sx, slot.h * sy);
  }

  for (const n of world.npcs) {
    ctx.fillStyle = "#a3c987";
    ctx.beginPath();
    ctx.arc(mx + n.x * sx, my + n.y * sy, 2, 0, Math.PI * 2);
    ctx.fill();
  }

  const camLeft = Math.max(0, world.camera.x);
  const camTop = Math.max(0, world.camera.y);
  const camW = Math.min(WORLD_WIDTH - camLeft, VIEW_WIDTH / world.camera.zoom);
  const camH = Math.min(WORLD_HEIGHT - camTop, VIEW_HEIGHT / world.camera.zoom);

  ctx.strokeStyle = "rgba(244, 238, 226, 0.65)";
  ctx.lineWidth = 1.2;
  ctx.strokeRect(mx + camLeft * sx, my + camTop * sy, camW * sx, camH * sy);
  ctx.restore();
}

export function renderWorldCanvas(
  ctx: CanvasRenderingContext2D,
  world: WorldState,
  snapshot: WorldSnapshot,
): void {
  const event = getShiftEvent(Math.min(snapshot.state.completedShifts, 1));
  const { allocation, switches } = snapshot;
  const residentialPowered = !world.blackout && switches.residential && allocation.residential >= 2.5;

  ctx.save();
  ctx.clearRect(0, 0, VIEW_WIDTH, VIEW_HEIGHT);
  ctx.fillStyle = "#141310";
  ctx.fillRect(0, 0, VIEW_WIDTH, VIEW_HEIGHT);

  const shakeX = world.screenShake > 0 ? (Math.random() - 0.5) * world.screenShake : 0;
  const shakeY = world.screenShake > 0 ? (Math.random() - 0.5) * world.screenShake : 0;
  ctx.scale(world.camera.zoom, world.camera.zoom);
  ctx.translate(-world.camera.x + shakeX, -world.camera.y + shakeY);

  drawTerrainAndRiver(ctx, event.shiftNumber, world.time);
  drawCables(ctx, snapshot, world.time);
  drawTreesAndLamps(ctx, residentialPowered, world.time);
  drawBuildSlots(ctx, snapshot, world);
  drawSwitchPoles(ctx, snapshot, world);

  for (const zone of BUILDING_ZONES) {
    drawBuilding(ctx, zone, snapshot, world);
  }

  const sortedNpcs = [...world.npcs].sort((a, b) => a.y - b.y);
  for (const npc of sortedNpcs) {
    drawNpcSprite(ctx, npc, world.selectedNpcId === npc.id);
    drawNpcBubble(ctx, npc);
  }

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

  drawCallouts(ctx, world);
  ctx.restore();

  // Weather atmospheric tint
  const stormShade = world.blackout ? 0.42 : event.shiftNumber >= 2 ? 0.2 : 0.08;
  ctx.fillStyle = `rgba(10, 14, 18, ${stormShade})`;
  ctx.fillRect(0, 0, VIEW_WIDTH, VIEW_HEIGHT);
  if (world.lightningAlpha > 0.01) {
    ctx.fillStyle = `rgba(228, 240, 255, ${world.lightningAlpha})`;
    ctx.fillRect(0, 0, VIEW_WIDTH, VIEW_HEIGHT);
  }

  drawMinimap(ctx, world, snapshot);
}
