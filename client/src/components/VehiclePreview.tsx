import { useId, type CSSProperties } from "react";
import {
  CHASSIS_ASSET_MANIFEST,
  CHASSIS_OVERLAY_CALIBRATION,
  getFacingAngle,
  normalizeChassisCode,
  normalizeWeaponCode,
  resolveVehicleColorZones,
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
 * Shared Garage/HUD preview using `resolveVehicleColorZones` so purchased
 * colors update identically in Garage, inspect modals, and BattleCanvas.
 */
export function VehiclePreview({
  spec,
  size = 112,
  accentHex = "#3b82f6",
  label,
}: VehiclePreviewProps) {
  const clipId = useId().replace(/:/g, "");
  const chassis = normalizeChassisCode(spec.chassisCode);
  const cal = CHASSIS_OVERLAY_CALIBRATION[chassis];
  const pCal = cal.preview;
  const colors = resolveVehicleColorZones({ ...spec, chassisCode: chassis });

  const w1 = normalizeWeaponCode(spec.weaponCode);
  const w2 = spec.weaponSlot2 ? normalizeWeaponCode(spec.weaponSlot2) : null;
  const deg = (getFacingAngle(spec.facing) * 180) / Math.PI;

  const bonusFront = Math.max(0, spec.bonusFrontArmor ?? 0);
  const bonusBack = Math.max(0, spec.bonusBackArmor ?? 0);
  const bonusLeft = Math.max(0, spec.bonusLeftArmor ?? 0);
  const bonusRight = Math.max(0, spec.bonusRightArmor ?? 0);

  const frontPad = bonusFront > 0 ? Math.min(8, bonusFront * 0.55) : 0;
  const backPad = bonusBack > 0 ? Math.min(7, bonusBack * 0.55) : 0;
  const leftPad = bonusLeft > 0 ? Math.min(7, bonusLeft * 0.55) : 0;
  const rightPad = bonusRight > 0 ? Math.min(7, bonusRight * 0.55) : 0;

  const hoodBandH = pCal.hood.height / 3;
  const roofBandH = pCal.roof.height / 3;

  const maskStyle: CSSProperties | undefined = cal.maskAsset
    ? {
        WebkitMaskImage: `url("${cal.maskAsset}")`,
        maskImage: `url("${cal.maskAsset}")`,
        WebkitMaskSize: `${pCal.maskWidthPct}% 100%`,
        maskSize: `${pCal.maskWidthPct}% 100%`,
        WebkitMaskRepeat: "no-repeat",
        maskRepeat: "no-repeat",
        WebkitMaskPosition: "center",
        maskPosition: "center",
        maskMode: "luminance",
      }
    : undefined;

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
            width: `${pCal.hullScalePct}%`,
            height: `${pCal.hullScalePct}%`,
            objectFit: "contain",
            pointerEvents: "none",
          }}
        />

        <div
          style={{
            position: "absolute",
            inset: 0,
            overflow: "hidden",
            pointerEvents: "none",
            ...(maskStyle ?? {}),
          }}
        >
          <svg
            viewBox="0 0 128 128"
            style={{
              width: "100%",
              height: "100%",
              pointerEvents: "none",
              display: "block",
            }}
            aria-hidden="true"
          >
            <defs>
              <clipPath id={`${clipId}-hood`}>
                <rect
                  x={pCal.hood.x}
                  y={pCal.hood.y}
                  width={pCal.hood.width}
                  height={pCal.hood.height}
                  rx={pCal.hood.rx}
                />
              </clipPath>
              <clipPath id={`${clipId}-roof`}>
                <rect
                  x={pCal.roof.x}
                  y={pCal.roof.y}
                  width={pCal.roof.width}
                  height={pCal.roof.height}
                  rx={pCal.roof.rx}
                />
              </clipPath>
            </defs>

            {frontPad > 0 && (
              <rect x={22 - frontPad} y={34} width={frontPad} height={60} rx={2} fill="#d29922" opacity={0.48} />
            )}
            {backPad > 0 && (
              <rect x={106} y={34} width={backPad} height={60} rx={2} fill="#d29922" opacity={0.42} />
            )}
            {leftPad > 0 && (
              <rect x={34} y={22 - leftPad} width={60} height={leftPad} rx={2} fill="#d29922" opacity={0.42} />
            )}
            {rightPad > 0 && (
              <rect x={34} y={106} width={60} height={rightPad} rx={2} fill="#d29922" opacity={0.42} />
            )}

            {/* Unified 6-zone overlay masked to slightly trimmed PNG contour */}
            <g
              opacity={colors.previewAlpha}
              style={{ mixBlendMode: cal.maskAsset ? "normal" : "screen" }}
            >
              <g clipPath={`url(#${clipId}-hood)`}>
                <rect x={pCal.hood.x} y={pCal.hood.y} width={pCal.hood.width} height={hoodBandH} fill={colors.hoodHex[0]} />
                <rect x={pCal.hood.x} y={pCal.hood.y + hoodBandH} width={pCal.hood.width} height={hoodBandH} fill={colors.hoodHex[1]} />
                <rect x={pCal.hood.x} y={pCal.hood.y + hoodBandH * 2} width={pCal.hood.width} height={hoodBandH} fill={colors.hoodHex[2]} />
              </g>
              <g clipPath={`url(#${clipId}-roof)`}>
                <rect x={pCal.roof.x} y={pCal.roof.y} width={pCal.roof.width} height={roofBandH} fill={colors.roofHex[0]} />
                <rect x={pCal.roof.x} y={pCal.roof.y + roofBandH} width={pCal.roof.width} height={roofBandH} fill={colors.roofHex[1]} />
                <rect x={pCal.roof.x} y={pCal.roof.y + roofBandH * 2} width={pCal.roof.width} height={roofBandH} fill={colors.roofHex[2]} />
              </g>
            </g>

            {w2 ? (
              <>
                <WeaponSvg weapon={w1} x={pCal.weaponDual.top.x} y={pCal.weaponDual.top.y} scale={pCal.weaponDual.top.scale} />
                <WeaponSvg weapon={w2} x={pCal.weaponDual.bottom.x} y={pCal.weaponDual.bottom.y} scale={pCal.weaponDual.bottom.scale} />
              </>
            ) : (
              <WeaponSvg weapon={w1} x={pCal.weaponSingle.x} y={pCal.weaponSingle.y} scale={pCal.weaponSingle.scale} />
            )}
          </svg>
        </div>
      </div>
    </div>
  );
}