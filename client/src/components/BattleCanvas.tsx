import { useEffect, useRef } from "react";
import { Application, Graphics, Text, TextStyle } from "pixi.js";

export interface ArenaPlayerView {
  sessionId: string;
  username: string;
  wins?: number;
  loadoutCode?: string;
  weaponCode?: string;
  weaponSlot2?: string;
  maxWeaponRange?: number;
  roofColors?: [string, string, string];
  hoodColors?: [string, string, string];
  bonusFrontArmor?: number;
  bonusBackArmor?: number;
  bonusRightArmor?: number;
  bonusLeftArmor?: number;
  lastTerrain?: string;
  facing?: "N" | "E" | "S" | "W";
  crashStatus?: string;
  score?: number;
  x: number;
  y: number;
  speed?: number;
  maxSpeed?: number;
  handlingClass?: number;
  handlingStatus?: number;
  hp: number;
  maxHp: number;
  moveRange?: number;
  tireHp?: number;
  maxTireHp?: number;
  tiresBlown?: number;
  dropAmmo?: number;
  frontArmor: number;
  backArmor: number;
  rightArmor: number;
  leftArmor: number;
  topArmor: number;
  underArmor: number;
  maxFrontArmor: number;
  maxBackArmor: number;
  maxRightArmor: number;
  maxLeftArmor: number;
  maxTopArmor: number;
  maxUnderArmor: number;
  hasMoved?: boolean;
  hasAttacked?: boolean;
  hasDropped?: boolean;
  eliminated: boolean;
  isActive: boolean;
  isSelf: boolean;
  color?: string;
}

export interface ArenaObstacleView {
  x: number;
  y: number;
}

export interface ArenaHazardView {
  x: number;
  y: number;
  kind: string;
}

interface Props {
  gridWidth: number;
  gridHeight: number;
  obstacles: ArenaObstacleView[];
  hazards?: ArenaHazardView[];
  players: ArenaPlayerView[];
  canMove: boolean;
  onTileClick: (x: number, y: number) => void;
}

export const VEHICLE_PALETTE = [
  "#3fb950",
  "#f85149",
  "#58a6ff",
  "#d29922",
  "#bc8cff",
  "#39d353",
];

const DEFAULT_ROOF: [string, string, string] = ["#3fb950", "#2ea043", "#1b3f36"];
const DEFAULT_HOOD: [string, string, string] = ["#3fb950", "#58a6ff", "#11161d"];

function parseHexColor(hex: string | undefined, fallback: number): number {
  if (!hex || typeof hex !== "string") return fallback;
  const cleaned = hex.trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) return fallback;
  return Number.parseInt(cleaned, 16);
}

function getFacingAngle(facing: string | undefined): number {
  switch (facing) {
    case "N":
      return -Math.PI / 2;
    case "S":
      return Math.PI / 2;
    case "W":
      return Math.PI;
    case "E":
    default:
      return 0;
  }
}

function drawWeaponMount(
  g: Graphics,
  weaponCode: string,
  cx: number,
  cy: number,
  scale: number
) {
  const code = (weaponCode || "mg").toLowerCase();
  if (code === "rocket") {
    g.roundRect(cx - 5.2 * scale, cy - 4.2 * scale, 10.4 * scale, 8.4 * scale, 2 * scale);
    g.fill({ color: 0x2b313a });
    g.stroke({ color: 0xf0a52a, width: Math.max(1, 1.2 * scale) });
    g.circle(cx + 4.8 * scale, cy - 2.1 * scale, Math.max(1.2, 1.5 * scale));
    g.circle(cx + 4.8 * scale, cy + 2.1 * scale, Math.max(1.2, 1.5 * scale));
    g.fill({ color: 0xff7b72 });
  } else if (code === "autocannon") {
    g.roundRect(cx - 4.6 * scale, cy - 3.6 * scale, 7.2 * scale, 7.2 * scale, 1.5 * scale);
    g.fill({ color: 0x30363d });
    g.stroke({ color: 0xd29922, width: Math.max(1, 1.2 * scale) });
    g.rect(cx + 2 * scale, cy - 2.7 * scale, 8.8 * scale, 1.9 * scale);
    g.rect(cx + 2 * scale, cy + 0.8 * scale, 8.8 * scale, 1.9 * scale);
    g.fill({ color: 0xc9d1d9 });
  } else {
    g.roundRect(cx - 3.6 * scale, cy - 2.5 * scale, 5.6 * scale, 5 * scale, 1 * scale);
    g.fill({ color: 0x484f58 });
    g.rect(cx + 2 * scale, cy - 1 * scale, 6.2 * scale, 2 * scale);
    g.fill({ color: 0xe6edf3 });
  }
}

export function BattleCanvas({
  gridWidth,
  gridHeight,
  obstacles,
  hazards = [],
  players,
  canMove,
  onTileClick,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const appRef = useRef<Application | null>(null);
  const readyRef = useRef<boolean>(false);
  const callbackRef = useRef(onTileClick);
  callbackRef.current = onTileClick;

  const latestPropsRef = useRef({
    gridWidth,
    gridHeight,
    obstacles,
    hazards,
    players,
    canMove,
  });
  latestPropsRef.current = {
    gridWidth,
    gridHeight,
    obstacles,
    hazards,
    players,
    canMove,
  };

  const renderBoard = () => {
    const app = appRef.current;
    const container = containerRef.current;
    if (!app || !readyRef.current || !container) return;

    const {
      gridWidth: gw,
      gridHeight: gh,
      obstacles: obsList,
      hazards: hazList,
      players: pList,
      canMove: moveEnabled,
    } = latestPropsRef.current;

    const availWidth = Math.max(240, container.clientWidth || 360);
    const tileSize = Math.max(24, Math.floor(availWidth / gw));
    const boardWidth = tileSize * gw;
    const boardHeight = tileSize * gh;

    if (app.renderer.width !== boardWidth || app.renderer.height !== boardHeight) {
      app.renderer.resize(boardWidth, boardHeight);
    }

    app.stage.removeChildren();

    const selfPlayer = pList.find((p) => p.isSelf);
    const moveRange = selfPlayer?.moveRange ?? 3;

    // 1. Alternating shaded grid tiles, subtle reachability highlights, and beveled blocks
    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        const isBlocked = obsList.some((o) => o.x === x && o.y === y);
        const isOccupied = pList.some((p) => !p.eliminated && p.x === x && p.y === y);
        const dist = selfPlayer
          ? Math.abs(x - selfPlayer.x) + Math.abs(y - selfPlayer.y)
          : 999;
        const isReachable =
          moveEnabled && !isBlocked && !isOccupied && dist >= 1 && dist <= moveRange;
        const isAlt = (x + y) % 2 === 1;

        const tile = new Graphics();
        tile.rect(x * tileSize, y * tileSize, tileSize, tileSize);

        if (isReachable) {
          tile.fill({ color: isAlt ? 0x22384d : 0x1c3044 });
          tile.stroke({ color: 0x3b6998, width: 1 });
        } else {
          tile.fill({ color: isAlt ? 0x1e242d : 0x191f28 });
          tile.stroke({ color: 0x2c333f, width: 1 });
        }

        if (isBlocked) {
          const pad = Math.max(4, Math.floor(tileSize * 0.12));
          const bw = tileSize - pad * 2;
          const bh = tileSize - pad * 2;
          tile.roundRect(x * tileSize + pad, y * tileSize + pad, bw, bh, 6);
          tile.fill({ color: 0x5a6270 });
          tile.stroke({ color: 0x7c8696, width: 1.5 });
          const innerPad = Math.max(3, Math.floor(bw * 0.18));
          tile.roundRect(
            x * tileSize + pad + innerPad,
            y * tileSize + pad + innerPad,
            bw - innerPad * 2,
            bh - innerPad * 2,
            4
          );
          tile.fill({ color: 0x677080, alpha: 0.55 });
        }

        if (!isBlocked) {
          tile.eventMode = "static";
          tile.cursor = isReachable ? "pointer" : "default";
          tile.on("pointertap", () => callbackRef.current(x, y));
        }
        app.stage.addChild(tile);
      }
    }

    // 2. Compass labels (N, E, S, W) matching reference screenshot
    const compassStyle = new TextStyle({
      fontSize: Math.max(10, Math.floor(tileSize * 0.25)),
      fill: 0x9ba3b0,
      fontWeight: "bold",
    });
    const north = new Text({ text: "N", style: compassStyle });
    north.position.set(boardWidth / 2 - north.width / 2, 3);
    const south = new Text({ text: "S", style: compassStyle });
    south.position.set(boardWidth / 2 - south.width / 2, boardHeight - south.height - 3);
    const west = new Text({ text: "W", style: compassStyle });
    west.position.set(4, boardHeight / 2 - west.height / 2);
    const east = new Text({ text: "E", style: compassStyle });
    east.position.set(boardWidth - east.width - 4, boardHeight / 2 - east.height / 2);
    app.stage.addChild(north, south, west, east);

    // 3. Detailed hazard cards (OIL puddle, 5-spike SPIKES cluster, double-chevron BOOST)
    for (const h of hazList) {
      const tx = h.x * tileSize;
      const ty = h.y * tileSize;
      const cx = tx + tileSize / 2;
      const pad = Math.max(3, Math.floor(tileSize * 0.08));
      const boxW = tileSize - pad * 2;
      const boxH = tileSize - pad * 2;
      const hg = new Graphics();

      if (h.kind === "oil") {
        hg.roundRect(tx + pad, ty + pad, boxW, boxH, 7);
        hg.fill({ color: 0x2a2214, alpha: 0.96 });
        const cy = ty + boxH * 0.44 + pad * 0.4;
        hg.ellipse(cx, cy, boxW * 0.36, boxH * 0.24);
        hg.fill({ color: 0x0b0e14 });
        hg.ellipse(cx - boxW * 0.08, cy - boxH * 0.05, boxW * 0.12, boxH * 0.06);
        hg.fill({ color: 0x3a414d, alpha: 0.7 });
      } else if (h.kind === "spikes") {
        hg.roundRect(tx + pad, ty + pad, boxW, boxH, 7);
        hg.fill({ color: 0x45181b, alpha: 0.96 });
        const topRowY = ty + pad + boxH * 0.33;
        const botRowY = ty + pad + boxH * 0.56;
        const sW = Math.max(3.5, boxW * 0.13);
        const sH = Math.max(4.5, boxH * 0.17);
        for (const ox of [-boxW * 0.2, 0, boxW * 0.2]) {
          hg.poly([
            cx + ox,
            topRowY - sH * 0.55,
            cx + ox + sW * 0.65,
            topRowY + sH * 0.45,
            cx + ox - sW * 0.65,
            topRowY + sH * 0.45,
          ]);
          hg.fill({ color: 0xd0d7de });
        }
        for (const ox of [-boxW * 0.11, boxW * 0.11]) {
          hg.poly([
            cx + ox,
            botRowY - sH * 0.5,
            cx + ox + sW * 0.6,
            botRowY + sH * 0.45,
            cx + ox - sW * 0.6,
            botRowY + sH * 0.45,
          ]);
          hg.fill({ color: 0xd0d7de });
        }
      } else {
        hg.roundRect(tx + pad, ty + pad, boxW, boxH, 7);
        hg.fill({ color: 0x163827, alpha: 0.96 });
        const chW = Math.max(5, boxW * 0.22);
        const chH = Math.max(3.5, boxH * 0.12);
        const c1 = ty + pad + boxH * 0.34;
        const c2 = ty + pad + boxH * 0.54;
        hg.moveTo(cx - chW, c1 + chH * 0.5);
        hg.lineTo(cx, c1 - chH * 0.5);
        hg.lineTo(cx + chW, c1 + chH * 0.5);
        hg.stroke({ color: 0x3fb950, width: 2.2 });
        hg.moveTo(cx - chW, c2 + chH * 0.5);
        hg.lineTo(cx, c2 - chH * 0.5);
        hg.lineTo(cx + chW, c2 + chH * 0.5);
        hg.stroke({ color: 0x3fb950, width: 2.2 });
      }
      app.stage.addChild(hg);

      const labelText = h.kind === "oil" ? "OIL" : h.kind === "spikes" ? "SPIKES" : "BOOST";
      const labelColor =
        h.kind === "oil" ? 0xe3b341 : h.kind === "spikes" ? 0xf85149 : 0x3fb950;
      const hLabel = new Text({
        text: labelText,
        style: new TextStyle({
          fontSize: Math.max(7, Math.floor(tileSize * 0.19)),
          fill: labelColor,
          fontWeight: "bold",
        }),
      });
      hLabel.position.set(cx - hLabel.width / 2, ty + boxH + pad - hLabel.height - 2);
      app.stage.addChild(hLabel);
    }

    // 4. Phase D2 Vehicles: distinct chassis silhouettes, 3-zone hood & roof, armor thickness, dual weapons
    pList.forEach((p, idx) => {
      if (p.eliminated) return;

      const cx = p.x * tileSize + tileSize / 2;
      const cy = p.y * tileSize + tileSize / 2;
      const chassis = (p.loadoutCode || "interceptor").toLowerCase();
      const fallbackHex = p.color || VEHICLE_PALETTE[idx % VEHICLE_PALETTE.length];
      const fallbackColor = parseHexColor(fallbackHex, 0x3fb950);

      const roofColors = p.roofColors || DEFAULT_ROOF;
      const hoodColors = p.hoodColors || DEFAULT_HOOD;
      const r1 = parseHexColor(roofColors[0], fallbackColor);
      const r2 = parseHexColor(roofColors[1], 0x2ea043);
      const r3 = parseHexColor(roofColors[2], 0x1b3f36);
      const h1 = parseHexColor(hoodColors[0], r1);
      const h2 = parseHexColor(hoodColors[1], 0x58a6ff);
      const h3 = parseHexColor(hoodColors[2], 0x11161d);

      const s = tileSize / 40;

      const armorFrontPad = Math.min(4.5 * s, Math.max(0, (p.bonusFrontArmor ?? 0) * 0.35 * s));
      const armorBackPad = Math.min(3.5 * s, Math.max(0, (p.bonusBackArmor ?? 0) * 0.35 * s));
      const armorLeftPad = Math.min(3.5 * s, Math.max(0, (p.bonusLeftArmor ?? 0) * 0.35 * s));
      const armorRightPad = Math.min(3.5 * s, Math.max(0, (p.bonusRightArmor ?? 0) * 0.35 * s));

      const carContainer = new Graphics();
      carContainer.position.set(cx, cy);
      carContainer.rotation = getFacingAngle(p.facing);

      const halfLen =
        chassis === "bruiser" ? 14.5 * s : chassis === "scout" ? 14.8 * s : 13.8 * s;
      const halfWid =
        chassis === "bruiser" ? 11.4 * s : chassis === "scout" ? 8.2 * s : 9.6 * s;

      carContainer.rect(
        -halfLen - armorBackPad,
        -halfWid - armorLeftPad,
        halfLen * 2 + armorFrontPad + armorBackPad,
        halfWid * 2 + armorLeftPad + armorRightPad
      );
      carContainer.fill({ color: 0x2b313a });
      carContainer.stroke({
        color: p.isSelf ? 0xf0f6fc : p.isActive ? 0xf0a52a : 0x8b949e,
        width: p.isSelf ? 2 : 1.2,
      });

      const wheelW = 5.2 * s;
      const wheelH = 2.4 * s;
      const flareOffsets =
        chassis === "bruiser"
          ? [-halfLen * 0.62, halfLen * 0.42]
          : chassis === "scout"
            ? [-halfLen * 0.58, halfLen * 0.52]
            : [-halfLen * 0.6, halfLen * 0.48];
      for (const fx of flareOffsets) {
        carContainer.rect(fx - wheelW / 2, -halfWid - wheelH * 0.65, wheelW, wheelH);
        carContainer.rect(fx - wheelW / 2, halfWid - wheelH * 0.35, wheelW, wheelH);
      }
      carContainer.fill({ color: 0x0d1117 });

      if (chassis === "bruiser") {
        carContainer.roundRect(-halfLen, -halfWid, halfLen * 2, halfWid * 2, 2.5 * s);
        carContainer.fill({ color: 0x1f242c });
      } else if (chassis === "scout") {
        carContainer.poly([
          -halfLen,
          -halfWid * 0.88,
          halfLen * 0.3,
          -halfWid,
          halfLen,
          0,
          halfLen * 0.3,
          halfWid,
          -halfLen,
          halfWid * 0.88,
        ]);
        carContainer.fill({ color: 0x1f242c });
      } else {
        carContainer.roundRect(-halfLen, -halfWid, halfLen * 2, halfWid * 2, 6.2 * s);
        carContainer.fill({ color: 0x1f242c });
      }

      const hoodStartX = halfLen * 0.08;
      const hoodWidth = halfLen * 0.84;
      const hoodHeight = halfWid * 1.44;
      carContainer.rect(hoodStartX, -hoodHeight / 2, hoodWidth, hoodHeight / 3);
      carContainer.fill({ color: h1 });
      carContainer.rect(hoodStartX, -hoodHeight / 6, hoodWidth, hoodHeight / 3);
      carContainer.fill({ color: h2 });
      carContainer.rect(hoodStartX, hoodHeight / 6, hoodWidth, hoodHeight / 3);
      carContainer.fill({ color: h3 });

      carContainer.rect(halfLen - 2 * s, -halfWid * 0.62, 1.8 * s, 2.6 * s);
      carContainer.rect(halfLen - 2 * s, halfWid * 0.62 - 2.6 * s, 1.8 * s, 2.6 * s);
      carContainer.fill({ color: 0xfff3b0 });
      carContainer.rect(-halfLen + 0.4 * s, -halfWid * 0.55, 1.5 * s, 2.2 * s);
      carContainer.rect(-halfLen + 0.4 * s, halfWid * 0.55 - 2.2 * s, 1.5 * s, 2.2 * s);
      carContainer.fill({ color: 0xff7b72 });

      const roofX = -halfLen * 0.66;
      const roofW = halfLen * 0.68;
      const roofH = halfWid * 1.24;
      carContainer.rect(roofX, -roofH / 2, roofW, roofH / 3);
      carContainer.fill({ color: r1 });
      carContainer.rect(roofX, -roofH / 6, roofW, roofH / 3);
      carContainer.fill({ color: r2 });
      carContainer.rect(roofX, roofH / 6, roofW, roofH / 3);
      carContainer.fill({ color: r3 });

      const w1 = p.weaponCode || "mg";
      const w2 = p.weaponSlot2 || "";
      if (w2) {
        drawWeaponMount(carContainer, w1, 0.8 * s, -roofH * 0.44, s * 0.8);
        drawWeaponMount(carContainer, w2, 0.8 * s, roofH * 0.44, s * 0.8);
      } else {
        drawWeaponMount(carContainer, w1, 0.8 * s, 0, s * 0.9);
      }

      app.stage.addChild(carContainer);

      // 5. Floating driver label pill matching screenshot (YOU [E] 100 / name)
      const shortName = p.isSelf ? "YOU" : p.username.split("@")[0].slice(0, 9);
      const pillLabel = `${shortName} [${p.facing || "E"}] ${p.hp}`;
      const labelText = new Text({
        text: pillLabel,
        style: new TextStyle({
          fontSize: Math.max(8, Math.floor(tileSize * 0.21)),
          fill: 0xf0f6fc,
          fontWeight: "bold",
        }),
      });
      const padX = 5;
      const pillW = labelText.width + padX * 2;
      const pillH = labelText.height + 3;
      const pillX = Math.max(2, Math.min(boardWidth - pillW - 2, cx - pillW / 2));
      const pillY = Math.max(2, Math.min(boardHeight - pillH - 2, p.y * tileSize - pillH - 3));

      const pillBg = new Graphics();
      pillBg.roundRect(pillX, pillY, pillW, pillH, 5);
      pillBg.fill({ color: 0x0d1117, alpha: 0.92 });
      pillBg.stroke({
        color: p.isSelf ? 0x2ea043 : fallbackColor,
        width: 1.5,
      });
      app.stage.addChild(pillBg);

      labelText.position.set(pillX + padX, pillY + 1.5);
      app.stage.addChild(labelText);
    });
  };

  useEffect(() => {
    let cancelled = false;
    const container = containerRef.current;
    if (!container) return;

    const app = new Application();
    appRef.current = app;

    void app
      .init({
        width: Math.max(240, container.clientWidth || 360),
        height: Math.max(240, container.clientWidth || 360),
        backgroundColor: 0x161b22,
        antialias: true,
      })
      .then(() => {
        if (cancelled || !containerRef.current) return;
        containerRef.current.innerHTML = "";
        containerRef.current.appendChild(app.canvas);
        readyRef.current = true;
        renderBoard();
      });

    const observer = new ResizeObserver(() => {
      renderBoard();
    });
    observer.observe(container);

    return () => {
      cancelled = true;
      readyRef.current = false;
      observer.disconnect();
      appRef.current = null;
      try {
        app.destroy(true, { children: true });
      } catch {
        // ignore
      }
    };
  }, []);

  useEffect(() => {
    renderBoard();
  }, [gridWidth, gridHeight, obstacles, hazards, players, canMove]);

  return (
    <div
      ref={containerRef}
      style={{
        width: "100%",
        borderRadius: 10,
        overflow: "hidden",
        border: "1px solid #30363d",
        backgroundColor: "#161b22",
      }}
    />
  );
}