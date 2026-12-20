import {
  CHASSIS_ASSET_MANIFEST,
  DEFAULT_HOOD_COLORS,
  DEFAULT_ROOF_COLORS,
  getFacingAngle,
  normalizeChassisCode,
  normalizeColorTriplet,
  normalizeWeaponCode,
  type VehicleVisualSpec,
} from "../lib/vehicleLayers";

interface VehiclePreviewProps {
  spec: VehicleVisualSpec;
  size?: number;
  accentHex?: string;
  label?: string;
}

function WeaponSvg({
  weapon,
  x,
  y,
  scale,
}: {
  weapon: "mg" | "autocannon" | "rocket";
  x: number;
  y: number;
  scale: number;
}) {
  return (
    <g transform={`translate(${x}, ${y}) scale(${scale})`}>
      {weapon === "rocket" ? (
        <>
          <rect
            x={-10}
            y={-8}
            width={20}
            height={16}
            rx={4}
            fill="#2b313a"
            stroke="#d29922"
            strokeWidth={1.6}
          />
          <circle cx={-11} cy={-4} r={3} fill="#ff7b72" />
          <circle cx={-11} cy={4} r={3} fill="#ff7b72" />
        </>
      ) : weapon === "autocannon" ? (
        <>
          <rect
            x={-5}
            y={-7}
            width={14}
            height={14}
            rx={3}
            fill="#30363d"
            stroke="#d29922"
            strokeWidth={1.6}
          />
          <rect x={-21} y={-5.2} width={16} height={3.6} fill="#c9d1d9" />
          <rect x={-21} y={1.6} width={16} height={3.6} fill="#c9d1d9" />
        </>
      ) : (
        <>
          <rect x={-4} y={-5} width={11} height={10} rx={2} fill="#484f58" />
          <rect x={-16} y={-2} width={12} height={4} fill="#e6edf3" />
        </>
      )}
    </g>
  );
}

/**
 * Shared Garage/HUD preview using the exact same VehicleVisualSpec contract
 * as BattleCanvas. Hull PNGs face left (-X) by default, so armor skirts and
 * weapon mounts match that coordinate frame before facing rotation.
 */
export function VehiclePreview({
  spec,
  size = 112,
  accentHex = "#3fb950",
  label,
}: VehiclePreviewProps) {
  const chassis = normalizeChassisCode(spec.chassisCode);
  const w1 = normalizeWeaponCode(spec.weaponCode);
  const w2 = spec.weaponSlot2 ? normalizeWeaponCode(spec.weaponSlot2) : null;
  const roofColors = normalizeColorTriplet(spec.roofColors, DEFAULT_ROOF_COLORS);
  const hoodColors = normalizeColorTriplet(spec.hoodColors, DEFAULT_HOOD_COLORS);
  const deg = (getFacingAngle(spec.facing) * 180) / Math.PI;

  const bonusFront = Math.max(0, spec.bonusFrontArmor ?? 0);
  const bonusBack = Math.max(0, spec.bonusBackArmor ?? 0);
  const bonusLeft = Math.max(0, spec.bonusLeftArmor ?? 0);
  const bonusRight = Math.max(0, spec.bonusRightArmor ?? 0);

  const frontPad = bonusFront > 0 ? Math.min(8, bonusFront * 0.55) : 0;
  const backPad = bonusBack > 0 ? Math.min(7, bonusBack * 0.55) : 0;
  const leftPad = bonusLeft > 0 ? Math.min(7, bonusLeft * 0.55) : 0;
  const rightPad = bonusRight > 0 ? Math.min(7, bonusRight * 0.55) : 0;

  return (
    <div
      style={{
        width: size,
        height: size,
        position: "relative",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 10,
        backgroundColor: "#12161e",
        border: `1px solid ${accentHex}44`,
        overflow: "hidden",
        flexShrink: 0,
      }}
      title={label || `${chassis} (${spec.facing || "E"})`}
    >
      <div
        style={{
          width: "100%",
          height: "100%",
          transform: `rotate(${deg}deg)`,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          position: "relative",
        }}
      >
        <img
          src={CHASSIS_ASSET_MANIFEST[chassis]}
          alt={`${chassis} hull`}
          draggable={false}
          style={{
            width: "84%",
            height: "84%",
            objectFit: "contain",
            pointerEvents: "none",
          }}
        />

        <svg
          viewBox="0 0 128 128"
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            pointerEvents: "none",
          }}
          aria-hidden="true"
        >
          {/* Softened directional armor accents ONLY when bonus*Armor > 0 */}
          {frontPad > 0 && (
            <rect
              x={26 - frontPad}
              y={32}
              width={frontPad}
              height={64}
              rx={2}
              fill="#d29922"
              opacity={0.48}
            />
          )}
          {backPad > 0 && (
            <rect
              x={102}
              y={32}
              width={backPad}
              height={64}
              rx={2}
              fill="#d29922"
              opacity={0.42}
            />
          )}
          {leftPad > 0 && (
            <rect
              x={32}
              y={26 - leftPad}
              width={64}
              height={leftPad}
              rx={2}
              fill="#d29922"
              opacity={0.42}
            />
          )}
          {rightPad > 0 && (
            <rect
              x={32}
              y={102}
              width={64}
              height={rightPad}
              rx={2}
              fill="#d29922"
              opacity={0.42}
            />
          )}

          <g opacity={0.72}>
            <rect x={36} y={54} width={22} height={6} rx={1} fill={hoodColors[0]} />
            <rect x={36} y={61} width={22} height={6} rx={1} fill={hoodColors[1]} />
            <rect x={36} y={68} width={22} height={6} rx={1} fill={hoodColors[2]} />
            <rect x={72} y={55} width={20} height={5.3} rx={1} fill={roofColors[0]} />
            <rect x={72} y={61.3} width={20} height={5.3} rx={1} fill={roofColors[1]} />
            <rect x={72} y={67.6} width={20} height={5.3} rx={1} fill={roofColors[2]} />
          </g>

          {w2 ? (
            <>
              <WeaponSvg weapon={w1} x={64} y={48} scale={0.75} />
              <WeaponSvg weapon={w2} x={64} y={80} scale={0.75} />
            </>
          ) : (
            <WeaponSvg weapon={w1} x={64} y={64} scale={0.85} />
          )}
        </svg>
      </div>
    </div>
  );
}