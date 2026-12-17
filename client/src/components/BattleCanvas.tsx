import { useEffect, useMemo, useRef, useState } from "react";
import { Application, Graphics, Text } from "pixi.js";

export const VEHICLE_PALETTE = ["#3fb950", "#f85149", "#58a6ff", "#d29922"];

export interface ArenaPlayerView {
  sessionId: string;
  username: string;
  loadoutCode: string;
  weaponCode: string;
  maxWeaponRange: number;
  lastTerrain: string;
  facing: string;
  crashStatus: string;
  score: number;
  x: number;
  y: number;
  speed: number;
  maxSpeed: number;
  handlingClass: number;
  handlingStatus: number;
  hp: number;
  maxHp: number;
  moveRange: number;
  tireHp: number;
  maxTireHp: number;
  tiresBlown: number;
  dropAmmo: number;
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
  hasMoved: boolean;
  hasAttacked: boolean;
  hasDropped: boolean;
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
  maxBoardPx?: number;
  obstacles: ArenaObstacleView[];
  hazards: ArenaHazardView[];
  players: ArenaPlayerView[];
  canMove: boolean;
  onTileClick: (x: number, y: number) => void;
}

export function BattleCanvas({
  gridWidth,
  gridHeight,
  maxBoardPx = 680,
  obstacles,
  hazards,
  players,
  canMove,
  onTileClick,
}: Props) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const appRef = useRef<Application | null>(null);
  const layerRef = useRef<Graphics | null>(null);
  const labelsRef = useRef<Text[]>([]);
  const canMoveRef = useRef<boolean>(canMove);
  const onTileClickRef = useRef<(x: number, y: number) => void>(onTileClick);
  const [canvasReady, setCanvasReady] = useState(false);
  const [tileSize, setTileSize] = useState<number>(36);

  canMoveRef.current = canMove;
  onTileClickRef.current = onTileClick;

  // 3-tier responsive board sizing: mobile (<600px), portrait tablet (600-839px), desktop/landscape (>=840px)
  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;

    const updateSize = () => {
      const availableWidth = el.clientWidth;
      if (availableWidth <= 0) return;

      const vw = window.innerWidth;
      const vh = window.innerHeight;

      let capPx: number;
      let heightRatio: number;
      let minBoardPx: number;

      if (vw >= 840) {
        capPx = maxBoardPx;
        heightRatio = 0.78;
        minBoardPx = 360;
      } else if (vw >= 600) {
        capPx = Math.min(maxBoardPx, 480);
        heightRatio = 0.46;
        minBoardPx = 300;
      } else {
        capPx = Math.min(maxBoardPx, 380);
        heightRatio = 0.39;
        minBoardPx = 250;
      }

      const maxByHeight = Math.floor(vh * heightRatio);
      const heightBounded = Math.max(minBoardPx, Math.min(capPx, maxByHeight));
      const targetBoard = Math.min(availableWidth, heightBounded);
      const nextTile = Math.max(24, Math.floor(targetBoard / gridWidth));
      setTileSize((prev) => (prev === nextTile ? prev : nextTile));
    };

    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    window.addEventListener("resize", updateSize);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", updateSize);
    };
  }, [gridWidth, maxBoardPx]);

  const coloredPlayers = useMemo(
    () =>
      players.map((p, idx) => ({
        ...p,
        color: p.color || VEHICLE_PALETTE[idx % VEHICLE_PALETTE.length],
      })),
    [players]
  );

  useEffect(() => {
    let mounted = true;
    let initialized = false;
    const app = new Application();
    setCanvasReady(false);

    (async () => {
      try {
        await app.init({
          width: gridWidth * tileSize,
          height: gridHeight * tileSize,
          background: "#0f141c",
          antialias: true,
          autoDensity: true,
          resolution: window.devicePixelRatio || 1,
        });
        initialized = true;
        if (!mounted || !containerRef.current) {
          if (app.renderer) {
            app.destroy(false, { children: true, texture: false });
          }
          return;
        }
        containerRef.current.innerHTML = "";
        containerRef.current.appendChild(app.canvas);
        const layer = new Graphics();
        layer.eventMode = "static";
        app.stage.addChild(layer);
        layerRef.current = layer;
        appRef.current = app;
        setCanvasReady(true);
      } catch (err) {
        console.error("PixiJS init error:", err);
      }
    })();

    return () => {
      mounted = false;
      setCanvasReady(false);
      labelsRef.current.forEach((t) => {
        try {
          t.destroy();
        } catch {
          // ignore cleanup error during unmount
        }
      });
      labelsRef.current = [];
      appRef.current = null;
      layerRef.current = null;
      if (initialized && app.renderer) {
        try {
          app.destroy(false, { children: true, texture: false });
        } catch {
          // ignore resize cleanup race during StrictMode remount
        }
      }
    };
  }, [gridWidth, gridHeight, tileSize]);

  useEffect(() => {
    const layer = layerRef.current;
    const app = appRef.current;
    if (!canvasReady || !layer || !app || !app.stage) return;

    layer.clear();
    layer.removeAllListeners();
    labelsRef.current.forEach((t) => {
      try {
        app.stage.removeChild(t);
        t.destroy();
      } catch {
        // ignore label cleanup error
      }
    });
    labelsRef.current = [];

    const boardWidth = gridWidth * tileSize;
    const boardHeight = gridHeight * tileSize;

    // 1. ASPHALT GRID TILES
    for (let y = 0; y < gridHeight; y++) {
      for (let x = 0; x < gridWidth; x++) {
        const tx = x * tileSize;
        const ty = y * tileSize;
        const subtleAlt = (x + y) % 2 === 0 ? "#1a2029" : "#1d242e";
        layer.rect(tx + 1, ty + 1, tileSize - 2, tileSize - 2);
        layer.fill(subtleAlt);
      }
    }

    // 2. VALID MOVE-RANGE HIGHLIGHTS (when active player can move)
    const selfPlayer = coloredPlayers.find((p) => p.isSelf && !p.eliminated);
    if (canMove && selfPlayer) {
      const blocked = new Set<string>();
      obstacles.forEach((o) => blocked.add(`${o.x},${o.y}`));
      coloredPlayers.forEach((p) => {
        if (!p.eliminated) blocked.add(`${p.x},${p.y}`);
      });

      for (let y = 0; y < gridHeight; y++) {
        for (let x = 0; x < gridWidth; x++) {
          const dist = Math.abs(x - selfPlayer.x) + Math.abs(y - selfPlayer.y);
          if (dist >= 1 && dist <= selfPlayer.moveRange && !blocked.has(`${x},${y}`)) {
            layer.roundRect(x * tileSize + 2, y * tileSize + 2, tileSize - 4, tileSize - 4, 3);
            layer.fill({ color: "#388bfd", alpha: 0.16 });
            layer.stroke({ width: 1, color: "#58a6ff", alpha: 0.5 });
          }
        }
      }
    }

    // 3. STYLIZED HAZARD TILES (OIL, SPIKES, BOOST)
    const hazFontSize = Math.min(11, Math.max(6, Math.floor(tileSize * 0.19)));
    for (const haz of hazards) {
      const hx = haz.x * tileSize;
      const hy = haz.y * tileSize;
      const cx = hx + tileSize / 2;
      const cy = hy + tileSize / 2;

      if (haz.kind === "oil") {
        layer.roundRect(hx + 2, hy + 2, tileSize - 4, tileSize - 4, 4);
        layer.fill({ color: "#2c2216", alpha: 0.9 });
        layer.ellipse(cx - 1, cy - 1, tileSize * 0.34, tileSize * 0.24);
        layer.fill("#0c0f14");
        layer.ellipse(cx + tileSize * 0.14, cy + tileSize * 0.08, tileSize * 0.16, tileSize * 0.12);
        layer.fill("#0c0f14");
        layer.ellipse(cx - tileSize * 0.1, cy - tileSize * 0.08, tileSize * 0.1, tileSize * 0.04);
        layer.fill({ color: "#6e7681", alpha: 0.45 });
      } else if (haz.kind === "spikes") {
        layer.roundRect(hx + 2, hy + 2, tileSize - 4, tileSize - 4, 4);
        layer.fill({ color: "#451720", alpha: 0.92 });
        const s = Math.max(3, Math.floor(tileSize * 0.12));
        const spikeCenters = [
          { x: hx + tileSize * 0.28, y: hy + tileSize * 0.34 },
          { x: hx + tileSize * 0.5, y: hy + tileSize * 0.28 },
          { x: hx + tileSize * 0.72, y: hy + tileSize * 0.34 },
          { x: hx + tileSize * 0.38, y: hy + tileSize * 0.58 },
          { x: hx + tileSize * 0.62, y: hy + tileSize * 0.58 },
        ];
        for (const sp of spikeCenters) {
          layer.poly([sp.x, sp.y - s, sp.x - s * 0.75, sp.y + s * 0.6, sp.x + s * 0.75, sp.y + s * 0.6]);
          layer.fill("#c9d1d9");
        }
      } else {
        layer.roundRect(hx + 2, hy + 2, tileSize - 4, tileSize - 4, 4);
        layer.fill({ color: "#12332a", alpha: 0.92 });
        const chevW = tileSize * 0.18;
        const chevH = tileSize * 0.13;
        for (const offset of [-tileSize * 0.14, tileSize * 0.04]) {
          const yMid = cy + offset;
          layer.moveTo(cx - chevW, yMid + chevH);
          layer.lineTo(cx, yMid - chevH * 0.4);
          layer.lineTo(cx + chevW, yMid + chevH);
          layer.stroke({ width: 2, color: "#3fb950", alpha: 0.9 });
        }
      }

      const tagColor =
        haz.kind === "oil" ? "#d29922" : haz.kind === "spikes" ? "#ff7b72" : "#7ee787";
      const tag = new Text({
        text: haz.kind.toUpperCase(),
        style: {
          fill: tagColor,
          fontSize: hazFontSize,
          fontWeight: "bold",
        },
      });
      tag.x = hx + Math.max(2, (tileSize - tag.width) / 2);
      tag.y = hy + tileSize - hazFontSize - 3;
      app.stage.addChild(tag);
      labelsRef.current.push(tag);
    }

    // 4. 3D-BEVELED METALLIC OBSTACLES
    for (const obs of obstacles) {
      const ox = obs.x * tileSize + 3;
      const oy = obs.y * tileSize + 3;
      const size = tileSize - 6;

      layer.roundRect(ox + 1, oy + 2, size, size - 1, 4);
      layer.fill("#0b0e14");

      layer.roundRect(ox, oy, size, size - 1, 4);
      layer.fill("#57606a");

      layer.roundRect(ox + 1.5, oy + 1.5, size - 3, size - 4, 3);
      layer.fill("#768390");

      layer.roundRect(ox + 4, oy + 4, Math.max(4, size - 8), Math.max(4, size - 9), 2);
      layer.fill("#636e7b");
    }

    // 5. COMPASS MARKERS (N / S / E / W)
    const compassSize = Math.min(13, Math.max(10, Math.floor(tileSize * 0.22)));
    const compassMarkers: Array<{ label: string; x: number; y: number }> = [
      { label: "N", x: boardWidth / 2 - 4, y: 3 },
      { label: "S", x: boardWidth / 2 - 4, y: boardHeight - compassSize - 3 },
      { label: "W", x: 4, y: boardHeight / 2 - compassSize / 2 },
      { label: "E", x: boardWidth - compassSize - 2, y: boardHeight / 2 - compassSize / 2 },
    ];
    for (const marker of compassMarkers) {
      const cText = new Text({
        text: marker.label,
        style: { fill: "#8b949e", fontSize: compassSize, fontWeight: "bold" },
      });
      cText.x = marker.x;
      cText.y = marker.y;
      app.stage.addChild(cText);
      labelsRef.current.push(cText);
    }

    // Click/tap listener for movement
    layer.on("pointerdown", (e) => {
      if (!canMoveRef.current) return;
      const local = layer.toLocal(e.global);
      const gx = Math.floor(local.x / tileSize);
      const gy = Math.floor(local.y / tileSize);
      onTileClickRef.current(gx, gy);
    });

    // 6. TOP-DOWN ORIENTED VEHICLES + ACTIVE-TURN GLOW
    const lightLen = Math.max(2, Math.round(tileSize * 0.06));
    const lightWid = Math.max(3, Math.round(tileSize * 0.09));

    coloredPlayers.forEach((p) => {
      if (p.eliminated) return;
      const color = p.color || VEHICLE_PALETTE[0];
      const tx = p.x * tileSize;
      const ty = p.y * tileSize;
      const cx = tx + tileSize / 2;
      const cy = ty + tileSize / 2;
      const dir = (p.facing || "E").toUpperCase();
      const isHorizontal = dir === "E" || dir === "W";

      if (p.isActive) {
        layer.roundRect(tx + 2, ty + 2, tileSize - 4, tileSize - 4, 5);
        layer.stroke({ width: 2, color: "#ffffff", alpha: 0.9 });
      }

      const carLen = tileSize * 0.66;
      const carWid = tileSize * 0.44;
      const wheelLen = Math.max(4, tileSize * 0.18);
      const wheelWid = Math.max(2, tileSize * 0.09);

      if (isHorizontal) {
        const left = cx - carLen / 2;
        const top = cy - carWid / 2;

        layer.roundRect(left + carLen * 0.14, top - wheelWid * 0.6, wheelLen, wheelWid, 1);
        layer.fill("#0b0e14");
        layer.roundRect(left + carLen * 0.62, top - wheelWid * 0.6, wheelLen, wheelWid, 1);
        layer.fill("#0b0e14");
        layer.roundRect(left + carLen * 0.14, top + carWid - wheelWid * 0.4, wheelLen, wheelWid, 1);
        layer.fill("#0b0e14");
        layer.roundRect(left + carLen * 0.62, top + carWid - wheelWid * 0.4, wheelLen, wheelWid, 1);
        layer.fill("#0b0e14");

        layer.roundRect(left, top, carLen, carWid, 4);
        layer.fill(color);
        layer.stroke({ width: 1, color: "#0d1117", alpha: 0.8 });

        const frontSign = dir === "E" ? 1 : -1;
        layer.roundRect(
          cx - carLen * 0.2 + frontSign * carLen * 0.04,
          top + carWid * 0.18,
          carLen * 0.4,
          carWid * 0.64,
          2
        );
        layer.fill("#11161d");

        const frontX = dir === "E" ? left + carLen - lightLen : left;
        const rearX = dir === "E" ? left : left + carLen - lightLen;
        layer.rect(frontX, top + 2, lightLen, lightWid);
        layer.fill("#f2cc60");
        layer.rect(frontX, top + carWid - lightWid - 2, lightLen, lightWid);
        layer.fill("#f2cc60");
        layer.rect(rearX, top + 2, lightLen, lightWid);
        layer.fill("#ff7b72");
        layer.rect(rearX, top + carWid - lightWid - 2, lightLen, lightWid);
        layer.fill("#ff7b72");
      } else {
        const left = cx - carWid / 2;
        const top = cy - carLen / 2;

        layer.roundRect(left - wheelWid * 0.6, top + carLen * 0.14, wheelWid, wheelLen, 1);
        layer.fill("#0b0e14");
        layer.roundRect(left - wheelWid * 0.6, top + carLen * 0.62, wheelWid, wheelLen, 1);
        layer.fill("#0b0e14");
        layer.roundRect(left + carWid - wheelWid * 0.4, top + carLen * 0.14, wheelWid, wheelLen, 1);
        layer.fill("#0b0e14");
        layer.roundRect(left + carWid - wheelWid * 0.4, top + carLen * 0.62, wheelWid, wheelLen, 1);
        layer.fill("#0b0e14");

        layer.roundRect(left, top, carWid, carLen, 4);
        layer.fill(color);
        layer.stroke({ width: 1, color: "#0d1117", alpha: 0.8 });

        const frontSign = dir === "S" ? 1 : -1;
        layer.roundRect(
          left + carWid * 0.18,
          cy - carLen * 0.2 + frontSign * carLen * 0.04,
          carWid * 0.64,
          carLen * 0.4,
          2
        );
        layer.fill("#11161d");

        const frontY = dir === "S" ? top + carLen - lightLen : top;
        const rearY = dir === "S" ? top : top + carLen - lightLen;
        layer.rect(left + 2, frontY, lightWid, lightLen);
        layer.fill("#f2cc60");
        layer.rect(left + carWid - lightWid - 2, frontY, lightWid, lightLen);
        layer.fill("#f2cc60");
        layer.rect(left + 2, rearY, lightWid, lightLen);
        layer.fill("#ff7b72");
        layer.rect(left + carWid - lightWid - 2, rearY, lightWid, lightLen);
        layer.fill("#ff7b72");
      }

      const noseOffset = carLen / 2 + 2;
      const tipLen = Math.max(4, tileSize * 0.13);
      const wing = Math.max(3, tileSize * 0.1);
      if (dir === "E") {
        layer.poly([
          cx + noseOffset + tipLen,
          cy,
          cx + noseOffset,
          cy - wing,
          cx + noseOffset,
          cy + wing,
        ]);
      } else if (dir === "W") {
        layer.poly([
          cx - noseOffset - tipLen,
          cy,
          cx - noseOffset,
          cy - wing,
          cx - noseOffset,
          cy + wing,
        ]);
      } else if (dir === "N") {
        layer.poly([
          cx,
          cy - noseOffset - tipLen,
          cx - wing,
          cy - noseOffset,
          cx + wing,
          cy - noseOffset,
        ]);
      } else {
        layer.poly([
          cx,
          cy + noseOffset + tipLen,
          cx - wing,
          cy + noseOffset,
          cx + wing,
          cy + noseOffset,
        ]);
      }
      layer.fill("#f0f6fc");
    });

    // 7. SECOND PASS: FLOATING DRIVER NAME + HP PILL LABELS (always crisp & on top)
    const hpFontSize = Math.min(13, Math.max(8, Math.floor(tileSize * 0.24)));
    coloredPlayers.forEach((p) => {
      if (p.eliminated) return;
      const dir = (p.facing || "E").toUpperCase();
      const rawName = (p.username || "Driver").trim();
      const nameChars = Array.from(rawName);
      const displayName =
        nameChars.length > 10 ? `${nameChars.slice(0, 9).join("")}…` : rawName;
      const label = `${displayName} [${dir}] ${p.hp}`;
      const hpText = new Text({
        text: label,
        style: {
          fill: "#f0f6fc",
          fontSize: hpFontSize,
          fontWeight: "bold",
        },
      });

      const pillW = hpText.width + 6;
      const pillH = hpText.height + 2;
      const rawX = p.x * tileSize + (tileSize - pillW) / 2;
      const pillX = Math.max(2, Math.min(boardWidth - pillW - 2, rawX));
      const pillY = p.y === 0 ? p.y * tileSize + tileSize + 1 : p.y * tileSize - pillH - 1;

      layer.roundRect(pillX, pillY, pillW, pillH, 3);
      layer.fill({ color: "#0d1117", alpha: p.isSelf ? 0.94 : 0.85 });
      layer.stroke({
        width: p.isSelf ? 1.5 : 1,
        color: p.color || VEHICLE_PALETTE[0],
        alpha: p.isSelf ? 1 : 0.8,
      });

      hpText.x = pillX + 3;
      hpText.y = pillY + 1;
      app.stage.addChild(hpText);
      labelsRef.current.push(hpText);
    });
  }, [canvasReady, gridWidth, gridHeight, tileSize, obstacles, hazards, coloredPlayers, canMove]);

  return (
    <div
      ref={wrapperRef}
      style={{
        width: "100%",
        display: "flex",
        justifyContent: "center",
      }}
    >
      <div
        ref={containerRef}
        style={{
          border: "1px solid #30363d",
          borderRadius: 8,
          overflow: "hidden",
          lineHeight: 0,
          touchAction: "none",
        }}
      />
    </div>
  );
}