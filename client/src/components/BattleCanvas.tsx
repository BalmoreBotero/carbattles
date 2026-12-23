import { useEffect, useRef, useState } from "react";
import { Application, Container, Graphics, Sprite, Text, TextStyle } from "pixi.js";
import {
  CHASSIS_OVERLAY_CALIBRATION,
  getFacingAngle,
  loadChassisMaskTexture,
  loadChassisTexture,
  normalizeChassisCode,
  parseHexColor,
  preloadAllChassisTextures,
  resolveVehicleColorZones,
} from "../lib/vehicleLayers";

export interface ArenaPlayerView {
  sessionId: string;
  username: string;
  wins?: number;
  loadoutCode?: string;
  weaponCode?: string;
  weaponSlot2?: string;
  maxWeaponRange?: number;
  overlayUnlocked?: boolean;
  unlockedPaintSlots?: number;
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
  onInspectPlayer?: (player: ArenaPlayerView) => void;
}

export const VEHICLE_PALETTE = [
  "#3fb950",
  "#f85149",
  "#58a6ff",
  "#d29922",
  "#bc8cff",
  "#39d353",
];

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
    g.stroke({ color: 0xd29922, width: Math.max(1, 1.1 * scale), alpha: 0.75 });
    g.circle(cx - 5.4 * scale, cy - 2.1 * scale, Math.max(1.2, 1.5 * scale));
    g.circle(cx - 5.4 * scale, cy + 2.1 * scale, Math.max(1.2, 1.5 * scale));
    g.fill({ color: 0xff7b72 });
  } else if (code === "autocannon") {
    g.roundRect(cx - 2.6 * scale, cy - 3.6 * scale, 7.2 * scale, 7.2 * scale, 1.5 * scale);
    g.fill({ color: 0x30363d });
    g.stroke({ color: 0xd29922, width: Math.max(1, 1.1 * scale), alpha: 0.75 });
    g.rect(cx - 10.8 * scale, cy - 2.7 * scale, 8.8 * scale, 1.9 * scale);
    g.rect(cx - 10.8 * scale, cy + 0.8 * scale, 8.8 * scale, 1.9 * scale);
    g.fill({ color: 0xc9d1d9 });
  } else {
    g.roundRect(cx - 2.0 * scale, cy - 2.5 * scale, 5.6 * scale, 5 * scale, 1 * scale);
    g.fill({ color: 0x484f58 });
    g.rect(cx - 8.2 * scale, cy - 1 * scale, 6.2 * scale, 2 * scale);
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
  onInspectPlayer,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const appRef = useRef<Application | null>(null);
  const readyRef = useRef<boolean>(false);
  const [texturesReady, setTexturesReady] = useState<boolean>(false);

  const callbackRef = useRef(onTileClick);
  callbackRef.current = onTileClick;
  const inspectRef = useRef(onInspectPlayer);
  inspectRef.current = onInspectPlayer;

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

  useEffect(() => {
    let active = true;
    void preloadAllChassisTextures()
      .catch(() => {
        // Fallback if any texture fails
      })
      .finally(() => {
        if (active) setTexturesReady(true);
      });
    return () => {
      active = false;
    };
  }, []);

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

    const occupantColorByTile = new Map<string, number>();
    pList.forEach((p, idx) => {
      if (p.eliminated) return;
      const hex = p.color || VEHICLE_PALETTE[idx % VEHICLE_PALETTE.length];
      occupantColorByTile.set(`${p.x},${p.y}`, parseHexColor(hex, 0x3fb950));
    });

    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        const isBlocked = obsList.some((o) => o.x === x && o.y === y);
        const occupantColor = occupantColorByTile.get(`${x},${y}`);
        const isOccupied = occupantColor !== undefined;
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

        if (occupantColor !== undefined && !isBlocked) {
          const inset = Math.max(1.5, tileSize * 0.04);
          tile.roundRect(
            x * tileSize + inset,
            y * tileSize + inset,
            tileSize - inset * 2,
            tileSize - inset * 2,
            6
          );
          tile.fill({ color: occupantColor, alpha: 0.1 });
          tile.stroke({ color: occupantColor, width: 2, alpha: 0.85 });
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

    pList.forEach((p, idx) => {
      if (p.eliminated) return;

      const cx = p.x * tileSize + tileSize / 2;
      const cy = p.y * tileSize + tileSize / 2;
      const chassis = normalizeChassisCode(p.loadoutCode);
      const cal = CHASSIS_OVERLAY_CALIBRATION[chassis];
      const bCal = cal.board;
      const colors = resolveVehicleColorZones({
        chassisCode: chassis,
        overlayUnlocked: p.overlayUnlocked,
        unlockedPaintSlots: p.unlockedPaintSlots,
        roofColors: p.roofColors,
        hoodColors: p.hoodColors,
      });

      const fallbackHex = p.color || VEHICLE_PALETTE[idx % VEHICLE_PALETTE.length];
      const fallbackColor = parseHexColor(fallbackHex, colors.stockBlueNum);

      const s = tileSize / 40;
      const bonusFront = Math.max(0, p.bonusFrontArmor ?? 0);
      const bonusBack = Math.max(0, p.bonusBackArmor ?? 0);
      const bonusLeft = Math.max(0, p.bonusLeftArmor ?? 0);
      const bonusRight = Math.max(0, p.bonusRightArmor ?? 0);

      const armorFrontPad = bonusFront > 0 ? Math.min(4.2 * s, bonusFront * 0.35 * s) : 0;
      const armorBackPad = bonusBack > 0 ? Math.min(3.5 * s, bonusBack * 0.35 * s) : 0;
      const armorLeftPad = bonusLeft > 0 ? Math.min(3.5 * s, bonusLeft * 0.35 * s) : 0;
      const armorRightPad = bonusRight > 0 ? Math.min(3.5 * s, bonusRight * 0.35 * s) : 0;

      const carContainer = new Container();
      carContainer.position.set(cx, cy);
      carContainer.rotation = getFacingAngle(p.facing);

      const halfLen =
        chassis === "bruiser" ? 14.5 * s : chassis === "scout" ? 14.8 * s : 13.8 * s;
      const halfWid =
        chassis === "bruiser" ? 11.4 * s : chassis === "scout" ? 8.2 * s : 9.6 * s;

      const armorG = new Graphics();
      armorG.ellipse(0, 0, halfLen * 1.05, halfWid * 1.15);
      armorG.fill({ color: fallbackColor, alpha: p.isActive ? 0.2 : 0.12 });

      const skirtColor = p.isSelf ? 0x2ea043 : p.isActive ? 0xd29922 : 0x768390;
      if (armorFrontPad > 0) {
        armorG.roundRect(-halfLen - armorFrontPad, -halfWid * 0.72, armorFrontPad, halfWid * 1.44, 1.5 * s);
        armorG.fill({ color: skirtColor, alpha: 0.52 });
      }
      if (armorBackPad > 0) {
        armorG.roundRect(halfLen, -halfWid * 0.72, armorBackPad, halfWid * 1.44, 1.5 * s);
        armorG.fill({ color: skirtColor, alpha: 0.42 });
      }
      if (armorLeftPad > 0) {
        armorG.roundRect(-halfLen * 0.72, -halfWid - armorLeftPad, halfLen * 1.44, armorLeftPad, 1.5 * s);
        armorG.fill({ color: skirtColor, alpha: 0.42 });
      }
      if (armorRightPad > 0) {
        armorG.roundRect(-halfLen * 0.72, halfWid, halfLen * 1.44, armorRightPad, 1.5 * s);
        armorG.fill({ color: skirtColor, alpha: 0.42 });
      }
      carContainer.addChild(armorG);

      const spriteSize = tileSize * bCal.spriteScale;
      void loadChassisTexture(chassis).then((tex) => {
        if (!appRef.current || !readyRef.current || carContainer.destroyed) return;
        const hullSprite = new Sprite(tex);
        hullSprite.anchor.set(0.5);
        hullSprite.width = spriteSize;
        hullSprite.height = spriteSize;
        carContainer.addChildAt(hullSprite, 1);
      });

      const overlayGroup = new Container();
      const maxZoneSpan = spriteSize * bCal.zoneSpanRatio;
      const hoodStartX = Math.max(-maxZoneSpan * 1.15, halfLen * bCal.hoodStartRatio);
      const hoodW = Math.min(maxZoneSpan * 0.98, halfLen * bCal.hoodWidthRatio);
      const hoodH = halfWid * bCal.hoodHeightRatio;
      const roofX = Math.max(-maxZoneSpan * 0.35, halfLen * bCal.roofStartRatio);
      const roofW = Math.min(maxZoneSpan, halfLen * bCal.roofWidthRatio);
      const roofH = halfWid * bCal.roofHeightRatio;

      const zonesG = new Graphics();
      zonesG.rect(hoodStartX, -hoodH / 2, hoodW, hoodH / 3);
      zonesG.fill({ color: colors.hoodNum[0], alpha: colors.boardAlpha });
      zonesG.rect(hoodStartX, -hoodH / 6, hoodW, hoodH / 3);
      zonesG.fill({ color: colors.hoodNum[1], alpha: colors.boardAlpha });
      zonesG.rect(hoodStartX, hoodH / 6, hoodW, hoodH / 3);
      zonesG.fill({ color: colors.hoodNum[2], alpha: colors.boardAlpha });

      zonesG.rect(roofX, -roofH / 2, roofW, roofH / 3);
      zonesG.fill({ color: colors.roofNum[0], alpha: colors.boardAlpha });
      zonesG.rect(roofX, -roofH / 6, roofW, roofH / 3);
      zonesG.fill({ color: colors.roofNum[1], alpha: colors.boardAlpha });
      zonesG.rect(roofX, roofH / 6, roofW, roofH / 3);
      zonesG.fill({ color: colors.roofNum[2], alpha: colors.boardAlpha });
      overlayGroup.addChild(zonesG);

      if (cal.maskAsset) {
        void loadChassisMaskTexture(chassis).then((maskTex) => {
          if (!appRef.current || !readyRef.current || carContainer.destroyed || !maskTex) return;
          const maskSprite = new Sprite(maskTex);
          maskSprite.anchor.set(0.5);
          maskSprite.position.set(chassis === "interceptor" ? -halfLen * 0.14 : 0, 0);
          maskSprite.width = spriteSize * (chassis === "interceptor" ? 1.29 : 1.0);
          maskSprite.height = spriteSize * (chassis === "interceptor" ? 1.47 : 1.0);
          overlayGroup.addChild(maskSprite);
          overlayGroup.mask = maskSprite;
        });
      }

      const weaponG = new Graphics();
      const w1 = p.weaponCode || "mg";
      const w2 = p.weaponSlot2 || "";
      const wx = halfLen * bCal.weaponXRatio;
      if (w2) {
        const wy = halfWid * bCal.weaponDualYRatio;
        drawWeaponMount(weaponG, w1, wx, -wy, s * 0.72);
        drawWeaponMount(weaponG, w2, wx, wy, s * 0.72);
      } else {
        drawWeaponMount(weaponG, w1, wx, 0, s * 0.8);
      }

      carContainer.addChild(overlayGroup, weaponG);

      if (inspectRef.current) {
        carContainer.eventMode = "static";
        carContainer.cursor = "pointer";
        carContainer.on("pointertap", (ev) => {
          ev.stopPropagation();
          inspectRef.current?.(p);
        });
      }

      app.stage.addChild(carContainer);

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
  }, [gridWidth, gridHeight, obstacles, hazards, players, canMove, texturesReady]);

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