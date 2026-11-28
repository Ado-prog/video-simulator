import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import Monitor, { type SubjectKind, type AfHit, ROW_GAP, rowCount, backgroundOffset } from "./Monitor";
import { MICS, MIC_BRANDS, INTERNAL_MIC, SOURCES, STEREO_PATTERNS, type SourceId, type PatternId, audioLevels, autoGain, effectiveMic } from "./audio";
import { stylesFor, makerLutsFor, CREATIVE_LUTS, NEUTRAL_LOOK } from "./looks";
import { ILLU } from "./illustrations";
import { shoeFits, NO_AUDIO, maxIsoFor, factsFor, slotsFor, sensorDR, SCENE_DR, pixelPitch, RONINS, RONIN_MODES, type RoninId, type RoninMode } from "./camdata";
import { RESOLUTIONS, CODECS, MEDIA, bitrate, containersFor, mediaClass, minutesOn, type ResolutionId, type CodecId } from "./formats";
import { zebraSpecFor, zebraBands, FRAME_RATIOS, FRAME_COLORS, type ZebraMode, type FrameRatioId, type FrameColor } from "./zebra";
import { sunDay, PLACES } from "./sun";
import { focusModes, focusLabel, focusTag, fixedFocus, validFocus, type FocusKind } from "./focus";
import PhotoDiagram from "./PhotoDiagram";
import { LensArt, IrisArt, CameraArt, MicArt, GearPhotoView, cameraKind } from "./GearArt";
import { CAMERA_PHOTOS, LENS_PHOTOS, MIC_PHOTOS } from "./photos";
import { lensFx, micFx, lowCutDb, fxText, connLabel } from "./features";
import { DICT, LANGUAGES, fill, loadLang, saveLang, type Lang } from "./i18n";
import { BRANDS, CAMERAS, lensesForCamera, maxApertureAt, logProfilesFor, type Lens } from "./gear";
import {
  SENSORS,
  SENSOR_KEYS,
  cocOf,
  cropOf,
  videoFrameHeight,
  depthOfField,
  stopsFrom,
  formatMeters,
} from "./optics";
import {
  SCENES,
  ISOS,
  SHUTTER_SPEEDS,
  correctShutter,
  nearestShutter,
  WB_MODES,
  type WbMode,
  formatShutter,
  cameraEV,
  whiteBalanceKelvin,
  colorCast,
  VIDEO_SYSTEMS,
  type VideoSystem,
  DEFAULT_FPS,
  videoShutters,
  shutter180,
  isFlickerSafe,
  autoIso,
  ND_FILTERS,
  BACKDROPS,
  PHOTO_BACKDROPS,
  BACKDROP_GROUPS,
  SKY_BACKDROPS,
  type BackdropKind,
  CPL_LOSS,
  pickNd,
  nearestIso,
  isoLabel,
} from "./lighting";

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);
const formatMinutes = (min: number) => (min >= 120 ? `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, "0")} min` : `${min} min`);

// Timeline frame rates offered by Final Cut Pro and DaVinci Resolve
const TIMELINE_RATES = [23.976, 24, 25, 29.97, 30, 47.952, 48, 50, 59.94, 60, 95.904, 96, 100, 119.88, 120];
const rateLabel = (r: number) => `${Number.isInteger(r) ? r : r.toFixed(2)}p`;
/** NTSC cameras record 24/30/60/120 as 23.976/29.97/59.94/119.88. */
const realFps = (sys: VideoSystem, rate: number) =>
  sys === "NTSC" && rate !== 24 ? Math.round((rate * 1000) / 1001 * 1000) / 1000 : sys === "NTSC" ? 23.976 : rate;

// Focus distance slider runs on a log scale from 0.3 m to 30 m.
const D_MIN = 0.3;
const D_MAX = 30;
const toSlider = (m: number) => Math.round((Math.log(m / D_MIN) / Math.log(D_MAX / D_MIN)) * 1000);
const fromSlider = (v: number) => D_MIN * Math.pow(D_MAX / D_MIN, v / 1000);

const DEFAULT_CAMERA = "";
const DEFAULT_LENS = "";

type Theme = "system" | "light" | "dark";

function loadTheme(): Theme {
  try {
    const v = localStorage.getItem("video-sim-theme");
    if (v === "light" || v === "dark") return v;
  } catch {
    /* storage unavailable */
  }
  return "system";
}

export default function App() {
  const [lang, setLangState] = useState<Lang>(loadLang);
  const t = DICT[lang];
  const setLang = (l: Lang) => {
    setLangState(l);
    saveLang(l);
  };
  useEffect(() => {
    document.documentElement.lang = lang;
    document.title = `${t.appTitle} · Mustafi Studio`;
  }, [lang, t.appTitle]);

  const [theme, setTheme] = useState<Theme>(loadTheme);
  useEffect(() => {
    const root = document.documentElement;
    if (theme === "system") root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", theme);
    try {
      localStorage.setItem("video-sim-theme", theme);
    } catch {
      /* storage unavailable */
    }
  }, [theme]);
  const isDark =
    theme === "dark" ||
    (theme === "system" && typeof matchMedia !== "undefined" && matchMedia("(prefers-color-scheme: dark)").matches);

  // Phones: taller side view so its labels stay readable
  const [narrow, setNarrow] = useState(() => typeof matchMedia !== "undefined" && matchMedia("(max-width: 600px)").matches);
  useEffect(() => {
    if (typeof matchMedia === "undefined") return;
    const mq = matchMedia("(max-width: 600px)");
    const on = () => setNarrow(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);

  const [shootMode, setShootMode] = useState<"photo" | "video">("video");
  const isVideo = shootMode === "video";

  // ── Camera & lens
  const [cameraId, setCameraId] = useState(DEFAULT_CAMERA);
  const [lensId, setLensId] = useState(DEFAULT_LENS);
  const [manualSensor, setManualSensor] = useState("35mm (full frame)");
  const camera = CAMERAS.find((c) => c.id === cameraId);
  const lenses = lensesForCamera(camera);
  const lens = lenses.find((l) => l.id === lensId);
  const lfx = lens ? lensFx(lens) : null;
  const [lensOis, setLensOis] = useState(true); // OIS switch on the barrel
  const [lensMfSw, setLensMfSw] = useState(false); // AF/MF switch set to MF
  const [lensLim, setLensLim] = useState(false); // focus limiter on (near limit .. ∞)
  const sensorKey = lens?.sensor ?? camera?.sensor ?? manualSensor;
  const sensor = SENSORS[sensorKey] ?? SENSORS["35mm (full frame)"];
  const coc = cocOf(sensor);
  const crop = cropOf(sensor);
  const frameH = videoFrameHeight(sensor);
  const facts = factsFor(camera);

  // ── Optics
  const [focal, setFocal] = useState(50);
  const [aperture, setAperture] = useState(2.8);
  const [subjectM, setSubjectM] = useState(3); // where the subject stands ("Abstand")
  const [lensM, setLensM] = useState(3); // where the lens is focused (AF / focus ring)
  const [subject, setSubject] = useState<SubjectKind>("couple");

  const isPrime = !!lens && lens.minFocal === lens.maxFocal;
  const fMin = lens ? lens.minFocal : 3;
  const fMax = lens ? lens.maxFocal : 400;
  const apMin = lens ? maxApertureAt(lens, focal) : 0.95;
  const stops = useMemo(() => stopsFrom(apMin), [apMin]);
  const stopIndex = stops.reduce(
    (best, n, i) => (Math.abs(n - aperture) < Math.abs(stops[best] - aperture) ? i : best),
    0
  );

  const applyLens = (l: Lens) => {
    setLensId(l.id);
    const f = clamp(focal, l.minFocal, l.maxFocal);
    setFocal(f);
    const minAp = maxApertureAt(l, f);
    setAperture((a) => (l.fixedAperture ? minAp : Math.max(a, minAp)));
  };
  const selectCamera = (id: string) => {
    setCameraId(id);
    setLensId("");
    const cam = CAMERAS.find((c) => c.id === id);
    if (cam?.fixedLens) {
      const first = lensesForCamera(cam)[0];
      if (first) applyLens(first);
    } else if (camera?.fixedLens) {
      // leaving a fixed-lens camera (e.g. DJI 6.7 mm): its tiny focal length makes no sense here
      setFocal(50);
      setAperture(2.8);
    }
    const logs = logProfilesFor(cam);
    if (!logs.some((x) => x.id === profileId)) setProfileId("standard");
  };
  const selectLens = (id: string) => {
    const l = lenses.find((x) => x.id === id);
    if (l) applyLens(l);
    else setLensId("");
  };
  const changeFocal = (f: number) => {
    setFocal(f);
    if (lens) setAperture((a) => Math.max(a, maxApertureAt(lens, f)));
  };

  const dof = depthOfField(focal, aperture, lensM * 1000, coc);
  const totalMM = dof.far - dof.near;
  const eqFocal = Math.round(focal * crop);
  const diffractionAt = coc / 0.001342; // Airy disk ≈ 2.44 · 550 nm · N
  const canHyperfocal = dof.hyperfocal / 1000 <= D_MAX;

  // ── Light
  const [sceneId, setSceneId] = useState("hall");
  const scene = SCENES.find((s) => s.id === sceneId) ?? SCENES[0];
  const [boost, setBoost] = useState(0);
  const [lightK, setLightK] = useState(scene.kelvin);
  const [backdropId, setBackdropId] = useState("p-garden-sea");
  const bd = BACKDROPS[backdropId];
  const astroScene = sceneId === "astro"; // starry sky: only night-sky photos (or the drawn landscape) fit
  const skyPhoto = SKY_BACKDROPS.includes(backdropId);
  const usePhoto = !!bd?.photo && (astroScene ? skyPhoto : !skyPhoto);
  const viewPalette = bd && usePhoto ? { ...scene.palette, ...bd.palette } : bd && !bd.photo && !astroScene ? { ...scene.palette, ...bd.palette } : scene.palette;
  const backdropKind: BackdropKind = usePhoto ? "photo" : bd && !bd.photo && !astroScene ? bd.kind : scene.palette.indoor ? "curtain" : "trees";
  const pickBackdrop = (k: string) => {
    setBackdropId(k);
    if (SKY_BACKDROPS.includes(k) && sceneId !== "astro") selectScene("astro");
  };
  const selectScene = (id: string) => {
    setSceneId(id);
    if (id === "astro") setBackdropId((b) => (SKY_BACKDROPS.includes(b) || !b.startsWith("p-") ? b : "p-mw-alps"));
    const s = SCENES.find((x) => x.id === id);
    if (s) setLightK(s.kelvin);
    setBoost(0);
  };

  // ── Filters
  const [ndId, setNdId] = useState("none");
  const [vnd, setVnd] = useState(3);
  const [cplOn, setCplOn] = useState(false);
  const [cplRot, setCplRot] = useState(90);
  const [uvOn, setUvOn] = useState(false);
  const nd = ND_FILTERS.find((n) => n.id === ndId) ?? ND_FILTERS[0];
  const ndStops = ndId === "vnd" ? vnd : nd.stops;
  const filterStops = ndStops + (cplOn ? CPL_LOSS : 0);
  const cplEffect = cplOn ? Math.pow(Math.sin((cplRot * Math.PI) / 180), 2) : 0;
  const filterTag = [ndId === "vnd" ? `VND ${vnd}` : ndId !== "none" ? nd.label : "", cplOn ? "CPL" : "", uvOn ? "UV" : ""]
    .filter(Boolean)
    .join(" · ");

  // ── Video
  const [vSystem, setVSystem] = useState<VideoSystem>("PAL");
  const [fps, setFps] = useState(25);
  const [shutter, setShutter] = useState(1 / 50);
  const [isoAuto, setIsoAuto] = useState(true);
  const [isoCap, setIsoCap] = useState(0); // Auto-ISO upper limit, 0 = the camera's own maximum
  const [iso, setIso] = useState(800);
  const [wbMode, setWbMode] = useState<WbMode>("auto");
  const [wbK, setWbK] = useState(5600);
  const [profileId, setProfileId] = useState("standard");
  const [lutId, setLutId] = useState(""); // "" = first manufacturer LUT, "none" = flat Log
  const [styleId, setStyleId] = useState("");
  const logs = logProfilesFor(camera);
  const logProfile = logs.find((x) => x.id === profileId);
  const styles = stylesFor(camera);
  const style = styles.find((x) => x.id === styleId) ?? styles[0];
  const makerLuts = logProfile ? makerLutsFor(logProfile.name) : [];
  const creativeLut = CREATIVE_LUTS.find((x) => x.id === lutId);
  const makerLut = makerLuts.find((x) => x.id === lutId) ?? makerLuts[0];
  const lutNone = lutId === "none";
  const lutValue = lutNone ? "none" : creativeLut ? creativeLut.id : makerLut?.id ?? "none";
  const stdMinIso = factsFor(camera).isoMin ?? 100; // lowest native ISO without Log
  const minIso = logProfile?.minIso ?? stdMinIso;
  const baseIsos = logProfile && factsFor(camera).dualIso ? factsFor(camera).dualIso! : [];
  const camMaxIso = maxIsoFor(camera);
  const extMinIso = Math.round(stdMinIso / 2); // extended low ISO ("L"), only without Log
  const [dualMode, setDualMode] = useState<"auto" | "low" | "high">("auto");
  const dualAvail = shootMode === "video" && !!logProfile && baseIsos.length > 1;
  const dualFloor = dualAvail && dualMode === "high" ? baseIsos[baseIsos.length - 1] : 0;
  const lowestIso = Math.max(logProfile ? minIso : extMinIso, dualFloor);
  const isoChoices = [...new Set([...(logProfile ? [] : [extMinIso]), minIso, ...baseIsos, ...ISOS.filter((v) => v >= minIso && v <= camMaxIso), camMaxIso])].filter((v) => v >= dualFloor).sort((a, b) => a - b);
  const capChoices = isoChoices.filter((v) => v >= Math.max(400, minIso * 2) && v < camMaxIso);
  const autoMax = isoCap && isoCap < camMaxIso ? Math.max(isoCap, minIso) : camMaxIso;
  const fxIso = fxText(lang);
  const camDual = factsFor(camera).dualIso;
  const isoInfoLines = (video: boolean) => {
    const name = camera ? `${camera.brand} ${camera.model}` : "";
    const lines = [fill(fxIso.isoRange, name, `${stdMinIso}–${video ? camMaxIso : Math.max(51200, camMaxIso)}`), fill(fxIso.isoExtInfo, extMinIso, "")];
    if (video) {
      const logs = logProfilesFor(camera);
      if (logs.length) lines.push(fill(fxIso.isoLog, logs.map((l) => `${l.name} ${l.minIso}`).join(" · "), ""));
      if (camDual && camDual.length > 1) lines.push(fill(fxIso.isoDual, camDual.join(" / "), ""));
    }
    return lines;
  };

  const changeVideo = (sys: VideoSystem, rate: number) => {
    // a new system resets the timeline; a normal frame rate (≤ 30p) puts the timeline on the same rate,
    // higher rates keep the timeline so they play back as slow motion
    if (sys !== vSystem) setTimelineFps(sys === "NTSC" ? 29.97 : 25);
    else if (rate <= 30) setTimelineFps(realFps(sys, rate));
    setVSystem(sys);
    setFps(rate);
    setShutter(shutter180(sys, rate));
  };

  // photo settings
  const [expMode, setExpMode] = useState<"M" | "A">("M");
  const [photoShutter, setPhotoShutter] = useState(1 / 250);
  const [photoIso, setPhotoIso] = useState(800);
  const [photoIsoAuto, setPhotoIsoAuto] = useState(false);
  const [photoIsoCap, setPhotoIsoCap] = useState(0); // Auto-ISO upper limit in photo mode, 0 = camera maximum
  const [photoMinShutter, setPhotoMinShutter] = useState(0); // slowest shutter Auto-ISO allows in A mode, 0 = 1/focal length

  // ── Monitor assists
  const zSpec = zebraSpecFor(camera);
  const [zebraMode, setZebraMode] = useState<ZebraMode>("off");
  const [zebraLevels, setZebraLevels] = useState<Record<string, { z1: number; z2: number; w: number }>>({});
  const zl = zebraLevels[zSpec.brand] ?? { z1: zSpec.z1.def, z2: zSpec.z2?.def ?? 100, w: zSpec.z2?.defWidth ?? zSpec.z1.defWidth ?? 5 };
  const setZl = (patch: Partial<typeof zl>) => setZebraLevels((all) => ({ ...all, [zSpec.brand]: { ...zl, ...patch } }));
  const zMode: ZebraMode = !zSpec.z2 && zebraMode !== "off" ? "z1" : !zSpec.both && zebraMode === "z12" ? "z1" : zebraMode;
  const zWidth = zSpec.z1.kind === "band" ? zSpec.z1.defWidth ?? 5 : zl.w;
  const [falseColor, setFalseColor] = useState(false);
  const [wfmOn, setWfmOn] = useState(false);
  const [wfmType, setWfmType] = useState<"wave" | "vector">("wave");
  const [histogram, setHistogram] = useState(false);
  const [peaking, setPeaking] = useState(false);
  const [focusPhoto, setFocusPhoto] = useState<FocusKind>("s");
  const [focusVideo, setFocusVideo] = useState<FocusKind>("c");
  const [frameOn, setFrameOn] = useState(false);
  type Marker = { on: boolean; ratio: FrameRatioId; color: FrameColor };
  const [frameMarkers, setFrameMarkers] = useState<Marker[]>([
    { on: true, ratio: "2.39", color: "white" },
    { on: false, ratio: "9:16", color: "yellow" },
    { on: false, ratio: "4:5", color: "green" },
  ]);
  const setMarker = (i: number, patch: Partial<Marker>) =>
    setFrameMarkers((all) => all.map((m, k) => (k === i ? { ...m, ...patch } : m)));
  const markerCount = facts.frames ?? 1;
  const activeMarkers = frameMarkers.slice(0, markerCount).filter((m) => m.on);
  const [frameMask, setFrameMask] = useState(50);

  // ── Recording & movement (video)
  const [motion, setMotion] = useState<"static" | "slow" | "fast" | "walk" | "ronin" | "car">("static");
  const [roninId, setRoninId] = useState<RoninId>("rs4");
  const [roninMode, setRoninMode] = useState<RoninMode>("pf");
  const ronin = RONINS.find((r) => r.id === roninId) ?? RONINS[1];
  const [stab, setStab] = useState<"off" | "ibis" | "eis" | "boost">("ibis");
  const [timelineFps, setTimelineFps] = useState(25);
  const camRate = realFps(vSystem, fps);
  const tlRatio = camRate / timelineFps;
  const [resId, setResId] = useState<ResolutionId>("uhd");
  const [codecId, setCodecId] = useState<CodecId>("h265");
  const [containerId, setContainerId] = useState("");
  const containers = containersFor(camera);
  const container = containers.find((c) => c.id === containerId) ?? containers[0];
  const codec: CodecId = container.codecs.includes(codecId) ? codecId : container.codecs.includes("h265") ? "h265" : container.codecs[0];
  const stabCrop = isVideo ? (stab === "eis" ? 1.1 : stab === "boost" ? 1.25 : 1) : 1;
  const hfov = 2 * Math.atan((sensor.width / stabCrop) / 2 / focal) * (180 / Math.PI);
  const panSpeed = motion === "ronin" ? RONIN_MODES[roninMode] : { static: 0, slow: 10, fast: 60, walk: 15, car: 90 }[motion]; // degrees per second
  const leanDeg = isVideo && facts.readout > 0
    ? (Math.atan(((panSpeed * facts.readout) / 1000 / hfov) * (16 / 9)) * 180) / Math.PI
    : 0;
  const resolutions = RESOLUTIONS.filter((r) => !("needs" in r) || facts[r.needs]);
  const res = resolutions.find((r) => r.id === resId) ?? resolutions[1];
  const mbps = bitrate(res.id, codec, fps, container.factor);

  // ── Flash, shutter type, bracketing (photo)
  const [flashMode, setFlashMode] = useState<"off" | "ttl" | "hss">("off");
  const [shutterPick, setShutterType] = useState<"mech" | "efc" | "e">("mech");
  // only the shutter types this body really has (e.g. Z8/Z9, S9, A9 III: electronic only; R8/R50: no full mechanical)
  const shutterOpts = factsFor(camera).shutters ?? (["mech", "efc", "e"] as const);
  const shutterType = shutterOpts.includes(shutterPick) ? shutterPick : shutterOpts[0];
  const [bracketId, setBracketId] = useState<"off" | "3x1" | "5x1" | "3x2" | "5x2">("off");

  // ── Sun planner
  const [placeId, setPlaceId] = useState("zrh");
  const [geo, setGeo] = useState<{ lat: number; lon: number } | null>(null);
  const [geoFail, setGeoFail] = useState(false);
  const [sunDate, setSunDate] = useState(() => new Date().toISOString().slice(0, 10));
  const place = PLACES.find((x) => x.id === placeId) ?? PLACES[0];
  const sunPos = placeId === "geo" && geo ? geo : place;
  const sunTz = placeId === "geo" ? Intl.DateTimeFormat().resolvedOptions().timeZone : place.tz;
  const [sy, sm, sdd] = sunDate.split("-").map(Number);
  const sun = sunDay(Date.UTC(sy, (sm || 1) - 1, sdd || 1), sunPos.lat, sunPos.lon);
  const hm = (ms?: number) =>
    ms ? new Intl.DateTimeFormat(lang, { hour: "2-digit", minute: "2-digit", timeZone: sunTz }).format(ms) : "–";
  const span = (r?: [number, number]) => (r ? `${hm(r[0])}–${hm(r[1])}` : "–");
  const locate = () => {
    if (!navigator.geolocation) return setGeoFail(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGeo({ lat: pos.coords.latitude, lon: pos.coords.longitude });
        setPlaceId("geo");
        setGeoFail(false);
      },
      () => setGeoFail(true)
    );
  };

  const sceneEV = scene.ev + boost - filterStops;
  const activeLog = isVideo ? logProfile : undefined;
  const look = activeLog ? (lutNone ? NEUTRAL_LOOK : creativeLut?.look ?? makerLut?.look ?? NEUTRAL_LOOK) : style.look;
  const lutTag = lutNone ? "" : creativeLut ? ` + ${t[creativeLut.id]}` : " + LUT";
  const activeMinIso = isVideo ? Math.max(minIso, dualFloor) : stdMinIso;
  // photo Auto-ISO: M keeps the shutter and moves the ISO; A holds the minimum shutter speed and raises the ISO
  // up to the limit, only then the shutter gets slower
  const photoMaxIso = Math.max(51200, camMaxIso);
  const pCap = photoIsoCap && photoIsoCap < photoMaxIso ? photoIsoCap : photoMaxIso;
  const pMinT = photoMinShutter || nearestShutter(1 / Math.max(1, focal * crop));
  const pAuto = (() => {
    const fit = (tt: number) => clamp(tt, 1 / 8000, 30);
    if (!photoIsoAuto) return { iso: photoIso, t: expMode === "A" ? fit(correctShutter(sceneEV, aperture, photoIso)) : photoShutter, capped: false };
    if (expMode === "M") {
      const raw = 100 * Math.pow(2, cameraEV(aperture, photoShutter, 100) - sceneEV);
      return { iso: clamp(raw, stdMinIso, pCap), t: photoShutter, capped: raw > pCap * 1.01 };
    }
    const t100 = correctShutter(sceneEV, aperture, stdMinIso);
    if (t100 <= pMinT) return { iso: stdMinIso, t: fit(t100), capped: false };
    const raw = (stdMinIso * t100) / pMinT;
    if (raw <= pCap) return { iso: raw, t: pMinT, capped: false };
    return { iso: pCap, t: fit(correctShutter(sceneEV, aperture, pCap)), capped: true };
  })();
  const pIso = pAuto.iso;
  const pIsoShown = isoLabel(pIso, stdMinIso);
  const effShutter = isVideo ? shutter : pAuto.t;
  const auto = autoIso(sceneEV, aperture, effShutter, activeMinIso, autoMax);
  const useAuto = isVideo && isoAuto;
  const effIso = isVideo ? (isoAuto ? auto.iso : Math.max(iso, lowestIso)) : pIso;
  const exposureDelta = sceneEV - cameraEV(aperture, effShutter, effIso);
  const shakeLimit = Math.max(1, Math.round((focal * crop) / (lfx?.ois && lensOis ? 4 : 1))); // lens OIS ≈ 2 stops
  const shakeRisk = !isVideo && !astroScene && effShutter > 1 / shakeLimit; // night sky: always on a tripod
  const camWbK = whiteBalanceKelvin(wbMode, lightK, wbK);
  const cast = colorCast(lightK, camWbK);
  const dualIso = isVideo && activeLog && facts.dualIso && facts.dualIso.length > 1 ? facts.dualIso : null;
  // noise follows the active base ISO: AUTO = highest base at or below the ISO, LOW = first circuit, HIGH = second circuit
  const activeBase = !dualIso ? 0 : dualMode === "low" ? dualIso[0] : dualMode === "high" ? dualIso[dualIso.length - 1] : [...dualIso].reverse().find((b) => effIso >= b) ?? dualIso[0];
  const onSecondBase = !!dualIso && activeBase > dualIso[0];
  const noiseIso = onSecondBase ? (effIso * dualIso![0]) / activeBase : effIso;
  const grain = Math.min(0.45, Math.max(0, Math.log2(noiseIso / 100)) * 0.045 * Math.sqrt(crop));
  // ── Noise simulation: ISO + under-exposure (shadows lifted) + Log, ETTR pulled down in post
  const [noiseOn, setNoiseOn] = useState(true);
  const [ettrPost, setEttrPost] = useState(false);
  const underEV = Math.max(0, -exposureDelta);
  const overEV = Math.max(0, exposureDelta);
  const clipHeadroom = isVideo && activeLog ? 2.5 : 1.2; // stops above "correct" before highlights clip
  const clipping = overEV > clipHeadroom;
  const noiseBase = Math.max(grain, 0.035 * Math.sqrt(crop)); // even base ISO has a little noise in the shadows
  const noiseAmt = Math.min(0.6, noiseBase * Math.pow(2, underEV * 0.65) * (isVideo && activeLog ? 1.35 : 1) * (ettrPost && overEV > 0 ? Math.pow(2, -Math.min(overEV, clipHeadroom) * 0.75) : 1));
  const noiseLevel = noiseAmt < 0.09 ? "low" : noiseAmt < 0.2 ? "mid" : "high";
  const shownDelta = ettrPost && overEV > 0 ? Math.max(0, overEV - clipHeadroom) : exposureDelta;

  // photo checks
  const mains = VIDEO_SYSTEMS[vSystem].mainsHz;
  const syncLimit = facts.sync;
  const syncBad = !isVideo && flashMode === "ttl" && !!syncLimit && effShutter < syncLimit - 1e-9;
  const bandOk = 1 / (2 * mains);
  const banding = !isVideo && shutterType === "e" && facts.readout > 0 && scene.palette.indoor && effShutter < bandOk - 1e-9;
  const bands = Math.max(1, Math.round((facts.readout / 1000) * 2 * mains));
  const camDR = sensorDR(sensorKey) - Math.max(0, Math.log2(effIso / 100)) * 0.6 + (activeLog ? 1 : 0);
  const sceneDR = SCENE_DR[sceneId] ?? 12;
  const brN = bracketId === "off" ? 1 : Number(bracketId[0]);
  const brStep = bracketId === "off" ? 0 : Number(bracketId[2]);
  const brGain = (brN - 1) * brStep;
  const brTimes = Array.from({ length: brN }, (_, i) => formatShutter(effShutter * Math.pow(2, (i - (brN - 1) / 2) * brStep)));
  const pitch = pixelPitch(sensor.width, sensor.height, facts.mp);
  const rule500 = 500 / (focal * crop);
  const npf = (35 * aperture + 30 * pitch) / focal;
  const starScene = sceneId === "night" || sceneId === "blue" || sceneId === "astro";
  // star trail on the monitor: real sky motion (15"/s) in screen pixels, made visible as soon as the NPF limit is passed
  const hfovDeg = (2 * Math.atan(sensor.width / 2 / focal) * 180) / Math.PI;
  const trailPx = astroScene ? Math.max(effShutter > npf ? (effShutter / npf - 1) * 2.4 : 0, (0.00418 * effShutter * 0.85 * 320) / hfovDeg) : 0;
  const flicker = isVideo && scene.palette.indoor && !isFlickerSafe(shutter, mains);
  const ideal = shutter180(vSystem, fps);
  const on180 = Math.abs(Math.log2(shutter / ideal)) < 0.2;

  const [exposeMsg, setExposeMsgRaw] = useState<{ head: string; lines: string[] } | null>(null);
  const setExposeMsg = (lines: string[] | null, head?: string) => setExposeMsgRaw(lines ? { head: head ?? fxText(lang).exHead, lines } : null);
  useEffect(() => setExposeMsgRaw(null), [shootMode, cameraId]);
  const exposeCorrectly = () => {
    const fxx = fxText(lang);
    const baseEV = scene.ev + boost - (cplOn ? CPL_LOSS : 0);
    if (!isVideo) {
      let ev = baseEV - ndStops;
      let tt = correctShutter(ev, aperture, pIso);
      let nd = ndId;
      if (tt < 1 / 8000) {
        const pickP = pickNd(Math.log2(1 / 8000 / tt) + ndStops);
        setNdId(pickP.id);
        nd = pickP.id;
        ev = baseEV - pickP.stops;
        tt = correctShutter(ev, aperture, pIso);
      }
      const ts = nearestShutter(tt);
      setPhotoShutter(ts);
      const lines = [fill(fxx.exAperture, `f/${aperture}`), fill(fxx.exShutterP, formatShutter(ts)), fill(fxx.exIsoP, pIsoShown)];
      if (nd !== "none") lines.push(fill(fxx.exNd, nd));
      if (ts > 1 / Math.max(1, Math.round(focal * crop))) lines.push(fxx.exShake);
      lines.push(fxx.exCheckP);
      setExposeMsg(lines);
      return;
    }
    const over = baseEV - cameraEV(aperture, shutter, minIso);
    const pick = pickNd(over);
    setNdId(pick.id);
    const newIso = nearestIso(minIso * Math.pow(2, pick.stops - over), minIso);
    if (!isoAuto) setIso(newIso);
    const lines = [fill(fxx.exShutterV, formatShutter(shutter)), fill(fxx.exAperture, `f/${aperture}`)];
    lines.push(pick.id !== "none" ? fill(fxx.exNd, pick.id) : fxx.exNoNd);
    lines.push(isoAuto ? fxx.exIsoAuto : fill(fxx.exIsoV, isoLabel(newIso, minIso)));
    if (over < -0.3) lines.push(fill(fxx.exDark, Math.abs(over).toFixed(1)));
    if (activeLog) lines.push(fill(fxx.exLog, activeLog.name, minIso));
    lines.push(fxx.exCheckV);
    setExposeMsg(lines);
  };

  // Milky Way preset: widest aperture, shutter at the NPF limit, ISO for a correct exposure, ~4000 K, focus at infinity
  const milkyWay = () => {
    const fxx = fxText(lang);
    const ap = apMin;
    setAperture(ap);
    const npfAp = (35 * ap + 30 * pitch) / focal;
    const ts = [...SHUTTER_SPEEDS].reverse().find((v) => v <= npfAp + 1e-6 && v <= 30) ?? 1;
    setPhotoShutter(ts);
    setExpMode("M");
    setNdId("none");
    const ev = scene.ev + boost;
    const isoNeed = 100 * Math.pow(2, cameraEV(ap, ts, 100) - ev);
    const iso = nearestIso(Math.min(Math.max(isoNeed, 800), 12800), 100);
    setPhotoIsoAuto(false);
    setPhotoIso(iso);
    setWbMode("kelvin");
    setWbK(4000);
    setLensM(D_MAX);
    const lines = [
      fill(fxx.astroAp, `f/${ap}`),
      fill(fxx.astroSh, formatShutter(ts), formatShutter(npfAp)),
      fill(fxx.astroIso, iso),
      fxx.astroWb,
      fxx.astroFocus,
      fxx.astroTripod,
    ];
    if (isoNeed > 12800) lines.push(fxx.astroDark);
    setExposeMsg(lines, fxx.astroHead);
  };

  const ndAtMost = (stops: number) => {
    const fixed = ND_FILTERS.filter((n) => n.id !== "vnd" && n.id !== "none");
    return [...fixed].reverse().find((n) => n.stops <= stops + 0.2) ?? ND_FILTERS[0];
  };
  const F_STOPS = [0.95, 1, 1.2, 1.4, 1.8, 2, 2.8, 3.5, 4, 5.6, 8, 11, 16, 22];
  // aperture that gains `stops` of light, but not wider than the lens allows
  const openBy = (ap: number, stops: number) => {
    const target = Math.max(apMin, ap / Math.pow(2, stops / 2));
    return F_STOPS.filter((f) => f >= apMin - 1e-6).reduce((b, f) => (Math.abs(Math.log2(f / target)) < Math.abs(Math.log2(b / target)) ? f : b), Math.max(apMin, F_STOPS[0]));
  };
  // ── "Minimise noise": base ISO / second base ISO, ND for ETTR in Log, open the aperture when it is dark
  const reduceNoise = () => {
    const fxx = fxText(lang);
    const baseEV = scene.ev + boost - (cplOn ? CPL_LOSS : 0);
    const lines: string[] = [];
    const fixedAp = !!lens?.fixedAperture;
    if (!isVideo) {
      setPhotoIsoAuto(false);
      setPhotoIso(stdMinIso);
      lines.push(fill(fxx.nzmBase, stdMinIso));
      let ap = aperture;
      const limit = nearestShutter(1 / Math.max(1, Math.round(focal * crop * (lfx?.ois && lensOis ? 0.25 : 1))));
      let tt = correctShutter(baseEV - ndStops, ap, stdMinIso);
      if (tt > limit && !fixedAp && apMin < ap) {
        { const na = openBy(ap, Math.log2(tt / limit)); if (na < ap - 1e-6) { ap = na; setAperture(ap); lines.push(fill(fxx.nzmOpen, `f/${ap}`)); } }
        tt = correctShutter(baseEV - ndStops, ap, stdMinIso);
      }
      if (tt < 1 / 8000) {
        const p = ndAtMost(Math.log2(1 / 8000 / tt) + ndStops); setNdId(p.id); lines.push(fill(fxx.nzmNd, p.id));
        tt = correctShutter(baseEV - p.stops, ap, stdMinIso);
      }
      const ts = nearestShutter(Math.min(tt, 30));
      setPhotoShutter(ts);
      lines.push(fill(fxx.nzmShutterP, formatShutter(ts), formatShutter(limit)));
      if (tt > limit) lines.push(fxx.nzmTripod);
      lines.push(fxx.nzmCheck);
      setExposeMsg(lines, fxx.nzmHead);
      return;
    }
    setIsoAuto(false);
    setNoiseOn(true);
    const ettr = activeLog ? 1.3 : 0; // Log: expose a bit brighter and pull down in post
    let ap = aperture;
    let over = baseEV - cameraEV(ap, shutter, minIso) - ettr; // > 0: too much light even at base ISO
    if (over < 0 && !fixedAp && apMin < ap) {
      { const na = openBy(ap, -over); if (na < ap - 1e-6) { ap = na; setAperture(ap); lines.push(fill(fxx.nzmOpen, `f/${ap}`)); } }
      over = baseEV - cameraEV(ap, shutter, minIso) - ettr;
    }
    let isoSet = minIso;
    if (over >= -0.2) {
      if (dualMode === "high") setDualMode("auto");
      const p = ndAtMost(over);
      setNdId(p.id);
      lines.push(fill(fxx.nzmBase, minIso));
      lines.push(p.id !== "none" ? fill(fxx.nzmNd, p.id) : fxx.exNoNd);
    } else {
      setNdId("none");
      const need = minIso * Math.pow(2, -over);
      const second = camDual && camDual.length > 1 && activeLog ? camDual[1] : 0;
      if (second) setDualMode("auto");
      if (second && need > second / Math.SQRT2) {
        isoSet = Math.max(second, nearestIso(need, minIso));
        lines.push(fill(fxx.nzmSecond, second));
      } else {
        isoSet = nearestIso(need, minIso);
        lines.push(isoSet <= minIso ? fill(fxx.nzmBase, minIso) : fill(fxx.nzmRaise, isoLabel(isoSet, minIso)));
      }
      if (need > Math.max(second, 3200)) lines.push(fill(fxx.nzmLight, Math.log2(need / Math.max(second || minIso, 3200)).toFixed(1)));
    }
    setIso(isoSet);
    if (activeLog) { setEttrPost(true); lines.push(fxx.nzmEttr); }
    lines.push(fxx.nzmCheck);
    setExposeMsg(lines, fxx.nzmHead);
  };

  // ── Audio
  const [micId, setMicId] = useState("rode-wpro");
  const [sourceId, setSourceId] = useState<SourceId>("speech");
  const [gain, setGain] = useState(0);
  const [autoLevel, setAutoLevel] = useState(false);
  const [limiter, setLimiter] = useState(true);
  const [lowCut, setLowCut] = useState(false);
  const [float32, setFloat32] = useState(true);
  const [patternId, setPatternId] = useState<PatternId | "">("");
  const [noiseCancel, setNoiseCancel] = useState(false);
  const [safetyOn, setSafetyOn] = useState(true);
  const [onboard, setOnboard] = useState(true);
  const mic = MICS.find((x) => x.id === micId) ?? INTERNAL_MIC;
  const pattern = mic.pat ? (patternId && mic.pat.includes(patternId) ? patternId : mic.pat[0]) : null;
  const f32On = !!mic.float32 && float32;
  // mono / stereo: depends on the mic (and for stereo mics on the chosen pattern)
  const [channelMode, setChannelMode] = useState<"stereo" | "mono">("stereo");
  const stereoPats = mic.pat?.filter((x) => STEREO_PATTERNS.includes(x)) ?? [];
  const canStereo = !!mic.stereo;
  const isStereo =
    canStereo && channelMode === "stereo" && (mic.stereo !== "pattern" || (pattern !== null && STEREO_PATTERNS.includes(pattern)));
  const pickChannels = (m: "stereo" | "mono") => {
    setChannelMode(m);
    if (mic.stereo === "pattern" && pattern) {
      if (m === "stereo" && !STEREO_PATTERNS.includes(pattern) && stereoPats[0]) setPatternId(stereoPats[0]);
      if (m === "mono" && STEREO_PATTERNS.includes(pattern) && mic.pat) setPatternId(mic.pat.find((x) => !STEREO_PATTERNS.includes(x)) ?? mic.pat[0]);
    }
  };
  const noAudio = !!camera && NO_AUDIO.includes(camera.id);
  const shoeBad = !noAudio && !!mic.shoe && !shoeFits(camera, mic.shoe);
  const fx = fxText(lang);
  const mfx = micFx(mic);
  const [micLc, setMicLc] = useState(0); // Hz, 0 = off
  const [micPad, setMicPad] = useState(0); // dB, 0 = off
  const [micStep, setMicStep] = useState(0); // dB on the level switch
  const [micBoost, setMicBoost] = useState(false);
  const mLc = mfx?.lowCut?.includes(micLc) ? micLc : 0;
  const mPad = mfx?.pad?.includes(micPad) ? micPad : 0;
  const mStep = mfx?.steps?.includes(micStep) ? micStep : 0;
  const [micNc, setMicNc] = useState(0); // index+1 of the NOISE CUT position, 0 = OFF
  const [micLimSw, setMicLimSw] = useState("OFF"); // limiter switch on the mic
  const [micDial, setMicDial] = useState(0); // dB on the mic's level dial
  const mNc = mfx?.noiseCut && micNc <= mfx.noiseCut.db.length ? micNc : 0;
  const ncDb = mNc ? mfx!.noiseCut!.db[mNc - 1] : 0;
  const mLim = mfx?.micLim?.includes(micLimSw) ? micLimSw : "OFF";
  const mDial = mfx?.dial ? Math.min(Math.max(micDial, mfx.dial[0]), mfx.dial[1]) : 0;
  const limiterAll = limiter || mLim !== "OFF";
  const audioBase = {
    mic: (() => { const m = effectiveMic(mic, pattern, noiseCancel); return ncDb ? { ...m, rejection: m.rejection + ncDb } : m; })(), source: sourceId, sceneId, outdoor: !scene.palette.indoor,
    cameraDistanceM: subjectM, lowCut, float32: f32On, micTrim: mPad + mStep + mDial, micCut: lowCutDb(mLc),
  };
  const effGain = autoLevel ? autoGain(audioBase) : gain;
  const audio = audioLevels({ ...audioBase, gain: effGain, limiter: limiterAll });
  const quality = audio.snr === null ? null : audio.snr >= 15 ? "good" : audio.snr >= 6 ? "fair" : "poor";
  const tooNoisy = audio.avg - audio.noiseFloor < 18;
  const safetyPeak = !f32On && mic.safety && safetyOn && (audio.clip || audio.overdriven) ? Math.round(audio.rawPeak + mic.safety) : null;
  const dmsBackup = mic.id === "pana-dms1" && safetyOn;
  const ch3 = dmsBackup ? audioLevels({ ...audioBase, mic: effectiveMic(mic, "omni", false), gain: effGain, limiter: limiterAll }) : null;
  const ch4 = dmsBackup ? audioLevels({ ...audioBase, mic: effectiveMic(mic, "omni", false), gain: effGain - 20, limiter: limiterAll }) : null;
  const typeLabel = { lav: t.t_lav, oncam: t.t_oncam, boom: t.t_boom, internal: t.t_internal }[mic.type];

  // ── Group rows: which rows are inside the sharp zone
  const rowsSharp = Array.from({ length: rowCount(subject) }, (_, i) => {
    const dist = (subjectM + i * ROW_GAP) * 1000;
    return dist >= dof.near - 1 && dist <= dof.far + 1;
  });

  // ── Custom modes C1–C4 (like a camera's "save to custom mode"), stored in this browser
  type CustomSlot = { name: string; saved: number; data: Record<string, unknown> };
  const SLOTS = ["C1", "C2", "C3", "C4"] as const;
  const [customs, setCustoms] = useState<Record<string, CustomSlot>>(() => {
    try {
      return JSON.parse(localStorage.getItem("video-sim-custom") ?? "{}");
    } catch {
      return {};
    }
  });
  const [slot, setSlot] = useState<(typeof SLOTS)[number]>("C1");
  const [tabPick, setTabPick] = useState<"cam" | "light" | "image" | "audio" | "assist" | "rec" | "custom">(() => {
    const v = (() => { try { return localStorage.getItem("video-sim-tab"); } catch { return null; } })();
    return (["cam", "light", "image", "audio", "assist", "rec", "custom"].includes(v ?? "") ? v : "cam") as "cam";
  });
  const pickTab = (id: typeof tabPick) => { setTabPick(id); try { localStorage.setItem("video-sim-tab", id); } catch { /* ignore */ } };
  // ── Resizable split between the monitor stage and the settings panel
  const deckRef = useRef<HTMLElement>(null);
  const [panelFrac, setPanelFrac] = useState(() => {
    try {
      const v = Number(localStorage.getItem("video-sim-deck"));
      if (v >= 0.25 && v <= 0.6) return v;
    } catch { /* storage unavailable */ }
    return 0.38;
  });
  const savePanel = (f: number) => {
    const v = Math.min(0.6, Math.max(0.25, f));
    setPanelFrac(v);
    try { localStorage.setItem("video-sim-deck", String(v)); } catch { /* storage unavailable */ }
  };
  const startDeckDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    const el = deckRef.current;
    if (!el) return;
    e.preventDefault();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const r = el.getBoundingClientRect();
      savePanel((r.right - ev.clientX) / r.width);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      document.body.classList.remove("is-resizing");
    };
    document.body.classList.add("is-resizing");
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const [sideOpen, setSideOpen] = useState(() => typeof window === "undefined" || !window.matchMedia("(max-width: 1000px)").matches);
  const [slotName, setSlotName] = useState("");
  const [customMsg, setCustomMsg] = useState("");
  const storeCustoms = (next: Record<string, CustomSlot>) => {
    setCustoms(next);
    try {
      localStorage.setItem("video-sim-custom", JSON.stringify(next));
    } catch {
      /* storage unavailable – kept for this visit only */
    }
  };
  const importRef = useRef<HTMLInputElement>(null);
  const exportCustoms = () => {
    const file = `video-simulator-modi-${new Date().toISOString().slice(0, 10)}.json`;
    const blob = new Blob([JSON.stringify({ app: "video-simulator", version: 1, modes: customs }, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = file;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    setCustomMsg(fill(t.customExported, file));
  };
  const importCustoms = async (f: File) => {
    try {
      const j = JSON.parse(await f.text());
      const modes = j?.app === "video-simulator" ? j.modes : null;
      const ok = modes && typeof modes === "object" ? Object.fromEntries(Object.entries(modes).filter(([k, v]) => (SLOTS as readonly string[]).includes(k) && v && typeof v === "object" && "data" in (v as object))) : {};
      if (!Object.keys(ok).length) return setCustomMsg(t.customImportBad);
      storeCustoms({ ...customs, ...(ok as Record<string, CustomSlot>) });
      setCustomMsg(fill(t.customImported, Object.keys(ok).length));
    } catch {
      setCustomMsg(t.customImportBad);
    }
  };
  const snapshot = () => ({
    shootMode, cameraId, lensId, manualSensor, focal, aperture, focusM: subjectM, lensM,
    vSystem, fps, shutter, isoAuto, isoCap, iso, wbMode, wbK, profileId, lutId, styleId,
    expMode, focusPhoto, focusVideo, photoShutter, photoIso, photoIsoAuto, photoIsoCap, photoMinShutter, ndId, vnd, cplOn, cplRot, uvOn,
    subject,
    zebraMode, zebraLevels, falseColor, wfmOn, wfmType, histogram, peaking, frameOn, frameMarkers, frameMask,
    motion, roninId, roninMode, stab, timelineFps, resId, codecId, containerId, flashMode, shutterType: shutterPick, bracketId,
    micId, channelMode, sourceId, gain, autoLevel, limiter, lowCut, float32, patternId, noiseCancel, safetyOn, onboard, micLc, micPad, micStep, micBoost, micNc, micLimSw, micDial, noiseOn, ettrPost, dualMode, lensOis, lensMfSw, lensLim,
  });
  const setters = {
    shootMode: setShootMode, cameraId: setCameraId, lensId: setLensId, manualSensor: setManualSensor, focal: setFocal,
    aperture: setAperture, focusM: setSubjectM, lensM: setLensM, vSystem: setVSystem, fps: setFps, shutter: setShutter, isoAuto: setIsoAuto, isoCap: setIsoCap,
    iso: setIso, wbMode: setWbMode, wbK: setWbK, profileId: setProfileId, lutId: setLutId, styleId: setStyleId,
    expMode: setExpMode, focusPhoto: setFocusPhoto, focusVideo: setFocusVideo, photoShutter: setPhotoShutter, photoIso: setPhotoIso, photoIsoAuto: setPhotoIsoAuto, photoIsoCap: setPhotoIsoCap, photoMinShutter: setPhotoMinShutter, ndId: setNdId, vnd: setVnd, cplOn: setCplOn,
    cplRot: setCplRot, uvOn: setUvOn,
    subject: setSubject, zebraMode: setZebraMode, zebraLevels: setZebraLevels, falseColor: setFalseColor,
    wfmOn: setWfmOn, wfmType: setWfmType, histogram: setHistogram, peaking: setPeaking, frameOn: setFrameOn,
    frameMarkers: setFrameMarkers, frameMask: setFrameMask, motion: setMotion, roninId: setRoninId, roninMode: setRoninMode, stab: setStab, containerId: setContainerId,
    timelineFps: setTimelineFps, resId: setResId, codecId: setCodecId, flashMode: setFlashMode, shutterType: setShutterType,
    bracketId: setBracketId, micId: setMicId, micLc: setMicLc, micPad: setMicPad, micStep: setMicStep, micBoost: setMicBoost, micNc: setMicNc, micLimSw: setMicLimSw, micDial: setMicDial, noiseOn: setNoiseOn, ettrPost: setEttrPost, dualMode: setDualMode, lensOis: setLensOis, lensMfSw: setLensMfSw, lensLim: setLensLim, channelMode: setChannelMode, sourceId: setSourceId, gain: setGain, autoLevel: setAutoLevel,
    limiter: setLimiter, lowCut: setLowCut, float32: setFloat32, patternId: setPatternId, noiseCancel: setNoiseCancel,
    safetyOn: setSafetyOn, onboard: setOnboard,
  } as unknown as Record<string, (v: unknown) => void>;
  const current = customs[slot];
  const pickSlot = (id: (typeof SLOTS)[number]) => {
    setSlot(id);
    setSlotName(customs[id]?.name ?? "");
    setCustomMsg("");
  };
  const saveCustom = () => {
    const name = slotName.trim() || current?.name || slot;
    storeCustoms({ ...customs, [slot]: { name, saved: Date.now(), data: snapshot() } });
    setSlotName(name);
    setCustomMsg(fill(t.customSaved, slot, name));
  };
  const renameCustom = () => {
    if (!current) return;
    const name = slotName.trim() || slot;
    storeCustoms({ ...customs, [slot]: { ...current, name } });
    setCustomMsg(fill(t.customRenamed, slot, name));
  };
  const loadCustom = () => {
    if (!current) return;
    for (const [k, v] of Object.entries(current.data)) setters[k]?.(v);
    setCustomMsg(fill(t.customLoaded, slot, current.name));
  };
  const clearCustom = () => {
    const next = { ...customs };
    delete next[slot];
    storeCustoms(next);
    setSlotName("");
    setCustomMsg(fill(t.customCleared, slot));
  };

  const sel = (id: string) => ({ id, className: "control" });
  const styleSelect = (id: string) => (
    <>
      <label htmlFor={id}>{t.pictureStyle}</label>
      <select {...sel(id)} value={style.id} onChange={(e) => setStyleId(e.target.value)}>
        {styles.map((x) => (
          <option key={x.id} value={x.id}>{x.name}</option>
        ))}
      </select>
    </>
  );

  const afList = focusModes(camera, isVideo);
  const afFixed = fixedFocus(camera);
  const mfBySwitch = !!lfx?.afmf && lensMfSw && !fixedFocus(camera);
  const afKind: FocusKind = mfBySwitch ? "mf" : validFocus(isVideo ? focusVideo : focusPhoto, camera, isVideo);
  const limOn = !!lfx?.limiter && lensLim;
  const lensMfd = lfx?.mfd ?? 0.05;
  const afNear = limOn ? Math.max(lfx!.limiter!, lensMfd) : lensMfd; // AF cannot focus closer than this
  const afMoving = isVideo && motion !== "static";

  // ── Autofocus engine: AF-S locks, AF-C follows, MF/DMF = focus ring (mouse wheel / slider)
  const [afTarget, setAfTarget] = useState(0); // row the AF point sits on, -1 = background
  const [afPoint, setAfPoint] = useState<AfHit | null>(null); // where the AF point was set with the mouse
  const [afPhase, setAfPhase] = useState<"hunt" | "locked">("locked");
  const [walking, setWalking] = useState(false); // demo: the couple walks towards the camera
  const rowsN = rowCount(subject);
  const bgM = subjectM + backgroundOffset(!!BACKDROPS[backdropId]?.photo);
  const pointM = (row: number, hit: AfHit | null) => (row < 0 ? hit?.distM ?? bgM : subjectM + Math.min(row, rowsN - 1) * ROW_GAP);
  const targetRaw = pointM(afTarget, afPoint);
  const targetM = Math.max(targetRaw, afNear);
  const tracking = !afFixed && (afKind === "c" || afKind === "f" || (afKind === "a" && (walking || afMoving)));
  const manualRing = !afFixed && (afKind === "mf" || afKind === "dmf");
  const afRef = useRef({ targetM, tracking, lensM, walking });
  afRef.current = { targetM, tracking, lensM, walking };
  const driveRef = useRef<{ from: number; to: number; t0: number } | null>(null);
  const walkRef = useRef({ dir: -1, last: 0 });
  useEffect(() => {
    let raf = 0;
    const tick = (now: number) => {
      const a = afRef.current;
      // demo walk: 6 m -> 1.8 m and back, about 1.2 m/s
      if (a.walking) {
        const w = walkRef.current;
        const dt = w.last ? Math.min(0.05, (now - w.last) / 1000) : 0;
        w.last = now;
        setSubjectM((m) => {
          let n = m + w.dir * 1.2 * dt;
          if (n <= 1.8) { n = 1.8; w.dir = 1; }
          if (n >= 6) { n = 6; w.dir = -1; }
          return n;
        });
      } else walkRef.current.last = 0;
      const d = driveRef.current;
      if (d) {
        // single AF: quick drive with a small overshoot, then lock
        const u = Math.min(1, (now - d.t0) / 420);
        const e = u < 1 ? 1 + 2.2 * Math.pow(u - 1, 3) + 1.2 * Math.pow(u - 1, 2) : 1;
        setLensM(Math.exp(Math.log(d.from) + (Math.log(d.to) - Math.log(d.from)) * e));
        if (u >= 1) {
          driveRef.current = null;
          setAfPhase("locked");
        }
      } else if (a.tracking && Math.abs(Math.log(a.targetM / a.lensM)) > 0.002) {
        setLensM(Math.exp(Math.log(a.lensM) + Math.log(a.targetM / a.lensM) * 0.2));
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  // fixed-focus cameras sit at their hyperfocal distance
  useEffect(() => {
    if (afFixed) setLensM(Math.min(dof.hyperfocal / 1000, D_MAX));
  }, [afFixed, dof.hyperfocal]);
  const runAf = (row: number, hit: AfHit | null = afPoint) => {
    setAfTarget(row);
    if (afFixed || afKind === "mf" || tracking) return;
    const to = pointM(row, hit);
    driveRef.current = { from: lensM, to, t0: performance.now() };
    setAfPhase("hunt");
  };
  const turnRing = (dy: number) => {
    driveRef.current = null;
    setLensM((m) => clamp(m * Math.exp(-dy * 0.0015), Math.max(D_MIN, lensMfd), D_MAX));
  };
  const setHyperfocal = () => {
    (isVideo ? setFocusVideo : setFocusPhoto)("mf");
    setLensM(dof.hyperfocal / 1000);
  };
  const pickAf = (hit: AfHit) => {
    setAfPoint(hit);
    runAf(hit.row, hit);
  };
  useEffect(() => setAfPoint(null), [subject]);
  const afMonitor = {
    frame: (afFixed ? "off" : afKind === "mf" ? (afPoint ? "mf" : "off") : tracking || afPhase === "locked" ? "ok" : "hunt") as "off" | "hunt" | "ok" | "mf",
    target: afTarget,
    point: afPoint,
    follow: tracking,
    manual: manualRing,
    onPick: afFixed ? undefined : pickAf,
    onWheel: manualRing ? turnRing : undefined,
  };
  const g_focus = (
    <>
            <label htmlFor="afmode">{t.focusMode}</label>
            {afFixed ? (
              <p className="note">{t.afFixed}</p>
            ) : (
              <>
                <select {...sel("afmode")} value={afKind} onChange={(e) => (isVideo ? setFocusVideo : setFocusPhoto)(e.target.value as FocusKind)}>
                  {afList.map((k) => (
                    <option key={k} value={k}>{focusLabel(camera, k, isVideo)} – {t.afModes[k]}</option>
                  ))}
                </select>
                <p className="note">{afKind === "mf" ? t.afHowMf : afKind === "dmf" ? t.afHowDmf : tracking ? t.afHowC : t.afHowS}</p>
                <div className="row-tools">
                  {afKind !== "mf" && (
                    <button type="button" className="btn-ghost" onClick={() => runAf(afTarget)}>{t.afButton}</button>
                  )}
                  <button type="button" className={`btn-ghost${walking ? " is-on" : ""}`} onClick={() => setWalking((w) => !w)}>
                    {walking ? t.walkStop : t.walkStart}
                  </button>
                </div>
                {manualRing && (
                  <>
                    <div className="row-label">
                      <label htmlFor="focusring">{t.focusRing}</label>
                      <output htmlFor="focusring">{formatMeters(lensM * 1000)}</output>
                    </div>
                    <input id="focusring" type="range" min={0} max={1000} value={toSlider(lensM)} onChange={(e) => { driveRef.current = null; setLensM(Math.max(lensMfd, fromSlider(Number(e.target.value)))); }} />
                  </>
                )}
                {!tracking && afKind !== "mf" && Math.abs(Math.log(lensM / targetM)) > 0.08 && afPhase === "locked" && (
                  <p className="warn">{fill(t.afStale, formatMeters(lensM * 1000), formatMeters(targetM * 1000))}</p>
                )}
                {afKind === "s" && (isVideo ? (
                  afMoving ? <p className="warn">{t.afSVideoMove}</p> : <p className="note">{t.afSVideo}</p>
                ) : (
                  <p className="note">{t.afSPhoto}</p>
                ))}
                {afKind === "c" && <p className="ok">{isVideo ? t.afCVideo : t.afCPhoto}</p>}
                {afKind === "a" && <p className="note">{t.afA}</p>}
                {afKind === "f" && <p className="ok">{t.afF}</p>}
                {afKind === "dmf" && <p className="note">{t.afDmf}</p>}
                {afKind === "mf" && (
                  <>
                    {peaking ? <p className="ok">{t.afMfPeak}</p> : <p className="warn">{t.afMfNoPeak}</p>}
                    {afMoving && aperture < 2.8 && <p className="warn">{t.afMfMove}</p>}
                  </>
                )}
              </>
            )}
    </>
  );
  const g_cam = (
    <>
{/* Camera & lens */}
          <fieldset className="group">
            <legend>{t.camera}</legend>
            <div className="art-wrap">
              {camera && CAMERA_PHOTOS[camera.id] ? (
                <GearPhotoView photo={CAMERA_PHOTOS[camera.id]} label={`${camera.brand} ${camera.model}`} lang={lang} />
              ) : (
                <CameraArt kind={cameraKind(camera?.id)} label={camera ? `${camera.brand} ${camera.model}` : t.manual} cam={camera} />
              )}
            </div>
            <label htmlFor="camera">{t.camera}</label>
            <select {...sel("camera")} value={cameraId} onChange={(e) => selectCamera(e.target.value)}>
              <option value="">— {t.manual} —</option>
              {BRANDS.map((b) => (
                <optgroup key={b} label={b}>
                  {CAMERAS.filter((c) => c.brand === b).map((c) => (
                    <option key={c.id} value={c.id}>{b} {c.model}</option>
                  ))}
                </optgroup>
              ))}
            </select>
            {camera ? (
              <>
                <label htmlFor="lens">{t.lens}</label>
                <select {...sel("lens")} value={lensId} onChange={(e) => selectLens(e.target.value)}>
                  {!camera.fixedLens && <option value="">— {t.manual} —</option>}
                  {[...new Set(lenses.map((l) => l.maker))].map((m) => (
                    <optgroup key={m} label={m}>
                      {lenses.filter((l) => l.maker === m).map((l) => (
                        <option key={l.id} value={l.id}>{m} {l.name}</option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </>
            ) : (
              <>
                <label htmlFor="sensor">{t.sensor}</label>
                <select {...sel("sensor")} value={manualSensor} onChange={(e) => setManualSensor(e.target.value)}>
                  {SENSOR_KEYS.map((k) => (
                    <option key={k} value={k}>{(t.sensors as Record<string, string>)[k] ?? k}</option>
                  ))}
                </select>
              </>
            )}
            {camera && (
            <p className="chip-row">
              <span className="chip">{(t.sensors as Record<string, string>)[sensorKey] ?? sensorKey}</span>
              {lens && (
                <span className="chip">
                  {isPrime ? `${lens.minFocal} mm` : `${lens.minFocal}–${lens.maxFocal} mm`} ·{" "}
                  {lens.apertureWide === lens.apertureTele ? `f/${lens.apertureWide}` : `f/${lens.apertureWide}–${lens.apertureTele}`}
                </span>
              )}
            </p>
            )}
          </fieldset>
    </>
  );
  const g_optics = (
    <>
{/* Optics */}
          <fieldset className="group">
            <legend>{t.optics}</legend>
            <div className="row-label">
              <label htmlFor="focus">{t.distance}</label>
              <output htmlFor="focus">{formatMeters(subjectM * 1000)}</output>
            </div>
            <input id="focus" type="range" min={0} max={1000} value={toSlider(subjectM)} onChange={(e) => { setWalking(false); setSubjectM(fromSlider(Number(e.target.value))); }} />

            {lens && LENS_PHOTOS[`${lens.maker}:${lens.name}`] && (
              <div className="art-wrap">
                <GearPhotoView photo={LENS_PHOTOS[`${lens.maker}:${lens.name}`]} label={`${lens.maker} ${lens.name}`} lang={lang} />
              </div>
            )}
            <div className="art-wrap art-wrap-lens">
              <LensArt focal={focal} minF={lens ? lens.minFocal : Math.round(focal)} maxF={lens ? lens.maxFocal : Math.round(focal)} maxAperture={apMin} lens={lens} />
            </div>
            {lfx && lens && (
              <div className="fx-box">
                <p className="eyebrow">{fx.lensFx}</p>
                <p className="chip-row">
                  <span className="chip">{fill(fx.mfd, formatMeters(lfx.mfd * 1000))}</span>
                  {lfx.weight && <span className="chip">{fill(fx.weight, lfx.weight)}</span>}
                  {lfx.sealed && <span className="chip">{fx.sealed}</span>}
                  {lfx.apRing && <span className="chip">{lfx.declick ? fx.declick : fx.apRing}</span>}
                  {lfx.clutch && <span className="chip">{fx.clutch}</span>}
                  {lfx.fn && <span className="chip">{fx.fn}</span>}
                  {lfx.ctrlRing && <span className="chip">{fx.ctrlRing}</span>}
                  {lfx.zoomLock && <span className="chip">{fx.zoomLock}</span>}
                  {lfx.pz && <span className="chip">{fx.pz}</span>}
                </p>
                {(lfx.ois || lfx.afmf) && (
                  <div className="checks">
                    {lfx.ois && (
                      <label className="check">
                        <input type="checkbox" id="lensois" checked={lensOis} onChange={(e) => setLensOis(e.target.checked)} />
                        {fx.oisSw}
                      </label>
                    )}
                    {lfx.afmf && !afFixed && (
                      <label className="check">
                        <input type="checkbox" id="lensmf" checked={lensMfSw} onChange={(e) => setLensMfSw(e.target.checked)} />
                        {fx.mfSw}
                      </label>
                    )}
                  </div>
                )}
                {lfx.limiter && (
                  <>
                    <label>{fx.limSw}</label>
                    <Seg label={fx.limSw} value={lensLim ? "far" : "full"} onChange={(v) => setLensLim(v === "far")} options={[{ v: "full", l: "FULL" }, { v: "far", l: `${formatMeters(lfx.limiter * 1000)} – ∞` }]} />
                  </>
                )}
                {subjectM < lfx.mfd && <p className="warn">{fill(fx.tooClose, formatMeters(subjectM * 1000), formatMeters(lfx.mfd * 1000))}</p>}
                {limOn && targetRaw < lfx.limiter! && <p className="warn">{fill(fx.limBlock, formatMeters(lfx.limiter! * 1000), formatMeters(targetRaw * 1000))}</p>}
                {limOn && targetRaw >= lfx.limiter! && <p className="ok">{fill(fx.limOk, formatMeters(lfx.limiter! * 1000))}</p>}
                {lfx.ois && (lensOis ? stab !== "off" && <p className="ok">{fx.oisOn}</p> : <p className="note">{fx.oisOff}</p>)}
                {isVideo && lfx.declick && <p className="note">{fx.declickTip}</p>}
              </div>
            )}
            <div className="row-label">
              <label htmlFor="focal">{t.focalLength}</label>
              <output htmlFor="focal">{Math.round(focal * 10) / 10} mm</output>
            </div>
            <input
              id="focal"
              type="range"
              min={fMin}
              max={isPrime ? fMin + 1 : fMax}
              step={1}
              value={focal}
              disabled={isPrime}
              onChange={(e) => changeFocal(Number(e.target.value))}
            />
            {Math.abs(crop - 1) > 0.05 && <p className="note">{fill(t.fullFrameEq, eqFocal)}</p>}

            <div className="row-label">
              <label htmlFor="aperture">{t.aperture}</label>
              <output htmlFor="aperture">f/{aperture}</output>
            </div>
            <div className="iris-row">
            <IrisArt aperture={aperture} />
            <input
              id="aperture"
              type="range"
              min={0}
              max={stops.length - 1}
              step={1}
              value={stopIndex}
              disabled={!!lens?.fixedAperture}
              onChange={(e) => setAperture(stops[Number(e.target.value)])}
            />
            </div>
            {aperture > diffractionAt && <p className="warn">{fill(t.diffraction, diffractionAt.toFixed(1))}</p>}

            {g_focus}
          </fieldset>
    </>
  );
  const g_light = (
    <>
{/* Light */}
          <fieldset className="group">
            <legend>{t.light}</legend>
            <label htmlFor="scene">{t.lightScene}</label>
            <select {...sel("scene")} value={sceneId} onChange={(e) => selectScene(e.target.value)}>
              {SCENES.map((s) => (
                <option key={s.id} value={s.id}>{(t.scenes as Record<string, string>)[s.id]}</option>
              ))}
            </select>
            <div className="row-label">
              <label htmlFor="boost">{t.lightIntensity}</label>
              <output htmlFor="boost">{boost > 0 ? "+" : ""}{boost.toFixed(1)} EV</output>
            </div>
            <input id="boost" type="range" min={-4} max={4} step={0.1} value={boost} onChange={(e) => setBoost(Number(e.target.value))} />
            <div className="row-label">
              <label htmlFor="lightK">{t.lightColor}</label>
              <output htmlFor="lightK">{lightK} K</output>
            </div>
            <input id="lightK" className="kelvin" type="range" min={2000} max={10000} step={100} value={lightK} onChange={(e) => setLightK(Number(e.target.value))} />
            <details className="sunplan">
              <summary>{t.sunPlan}</summary>
              <div className="grid2">
                <div>
                  <label htmlFor="place">{t.place}</label>
                  <select {...sel("place")} value={placeId} onChange={(e) => (e.target.value === "geo" ? locate() : setPlaceId(e.target.value))}>
                    {PLACES.map((x) => (
                      <option key={x.id} value={x.id}>{x.name}</option>
                    ))}
                    <option value="geo">{t.myLocation}</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="sundate">{t.date}</label>
                  <input id="sundate" className="control" type="date" value={sunDate} onChange={(e) => e.target.value && setSunDate(e.target.value)} />
                </div>
              </div>
              {geoFail && <p className="warn">{t.geoFail}</p>}
              {!sun.sunrise && !sun.sunset ? (
                <p className="note">{t.noSun}</p>
              ) : (
                <dl className="suntimes">
                  <dt>{t.blueAm}</dt><dd>{span(sun.blueAm)}</dd>
                  <dt>{t.goldenAm}</dt><dd>{span(sun.goldenAm)}</dd>
                  <dt>{t.sunrise}</dt><dd>{hm(sun.sunrise)}</dd>
                  <dt>{t.sunset}</dt><dd>{hm(sun.sunset)}</dd>
                  <dt>{t.goldenPm}</dt><dd>{span(sun.goldenPm)}</dd>
                  <dt>{t.bluePm}</dt><dd>{span(sun.bluePm)}</dd>
                </dl>
              )}
              <div className="sun-btns">
                <button type="button" className="btn-ghost" onClick={() => selectScene("golden")}>{t.toGolden}</button>
                <button type="button" className="btn-ghost" onClick={() => selectScene("blue")}>{t.toBlue}</button>
              </div>
            </details>
          </fieldset>
    </>
  );
  const g_photo = (
    <>
{/* Photo */}
          {!isVideo && (
          <fieldset className="group">
            <legend>{t.photo}</legend>
            <div className="seg" role="radiogroup" aria-label={t.mode}>
              {(["M", "A"] as const).map((m) => (
                <label key={m} className={`seg-item ${expMode === m ? "is-on" : ""}`}>
                  <input type="radio" name="expmode" id={`exp-${m}`} checked={expMode === m} onChange={() => setExpMode(m)} />
                  {m === "M" ? t.modeM : t.modeA}
                </label>
              ))}
            </div>
            <div className="grid2">
              <div>
                <label htmlFor="pshutter">{t.shutter}</label>
                {expMode === "M" ? (
                  <select {...sel("pshutter")} value={String(photoShutter)} onChange={(e) => setPhotoShutter(Number(e.target.value))}>
                    {SHUTTER_SPEEDS.map((v) => (
                      <option key={v} value={String(v)}>{formatShutter(v)}</option>
                    ))}
                  </select>
                ) : (
                  <output id="pshutter" className="readout">{formatShutter(effShutter)}</output>
                )}
              </div>
              <div>
                <label htmlFor="piso">ISO</label>
                <select {...sel("piso")} value={photoIsoAuto ? "auto" : String(photoIso)} onChange={(e) => {
                  if (e.target.value === "auto") setPhotoIsoAuto(true);
                  else {
                    setPhotoIsoAuto(false);
                    setPhotoIso(Number(e.target.value));
                  }
                }}>
                  <option value="auto">{t.isoAuto}{photoIsoAuto ? ` (${pIsoShown})` : ""}</option>
                  {[...new Set([extMinIso, stdMinIso, ...ISOS.filter((v) => v >= stdMinIso && v <= photoMaxIso)])].sort((a, b) => a - b).map((v) => (
                    <option key={v} value={String(v)}>{v < stdMinIso ? `L ${v} (${fxIso.isoExtShort})` : v}</option>
                  ))}
                </select>
              </div>
            </div>
            {isoInfoLines(false).map((l) => <p key={l} className="note iso-info">{l}</p>)}
            {!photoIsoAuto && pIso < stdMinIso && <p className="warn">{fill(fxIso.isoExt, pIso, stdMinIso)}</p>}
            {photoIsoAuto && (
              <>
                <div className="grid2">
                  <div>
                    <label htmlFor="pisocap">{t.isoCap}</label>
                    <select {...sel("pisocap")} value={String(pCap === photoMaxIso ? 0 : pCap)} onChange={(e) => setPhotoIsoCap(Number(e.target.value))}>
                      <option value="0">{fill(t.isoCapAuto, photoMaxIso)}</option>
                      {ISOS.filter((v) => v >= 400 && v < photoMaxIso).map((v) => (
                        <option key={v} value={String(v)}>{v}</option>
                      ))}
                    </select>
                  </div>
                  {expMode === "A" && (
                    <div>
                      <label htmlFor="pmint">{t.minShutter}</label>
                      <select {...sel("pmint")} value={String(photoMinShutter)} onChange={(e) => setPhotoMinShutter(Number(e.target.value))}>
                        <option value="0">{fill(t.minShutterAuto, formatShutter(pMinT))}</option>
                        {SHUTTER_SPEEDS.filter((v) => v >= 1 / 2000 && v <= 1 / 15).map((v) => (
                          <option key={v} value={String(v)}>{formatShutter(v)}</option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
                <p className="note">{expMode === "A" ? t.pAutoNoteA : t.pAutoNoteM}</p>
                {pAuto.capped && (
                  <p className="warn warn-strong">
                    {expMode === "A" ? fill(t.isoCapSlow, pCap, formatShutter(effShutter)) : fill(t.isoCapHit, pCap)}
                  </p>
                )}
              </>
            )}
            <label htmlFor="pwb">{t.wb}</label>
            <select {...sel("pwb")} value={wbMode} onChange={(e) => setWbMode(e.target.value as WbMode)}>
              {WB_MODES.map((m) => (
                <option key={m} value={m}>{(t.wbModes as Record<string, string>)[m]}</option>
              ))}
            </select>
            {styleSelect("pstyle")}
            {wbMode === "kelvin" && (
              <>
                <div className="row-label">
                  <label htmlFor="pwbK">Kelvin</label>
                  <output htmlFor="pwbK">{wbK} K</output>
                </div>
                <input id="pwbK" className="kelvin" type="range" min={2500} max={10000} step={100} value={wbK} onChange={(e) => setWbK(Number(e.target.value))} />
              </>
            )}
            {shakeRisk && <p className="warn">{fill(t.shake, shakeLimit)}</p>}
          </fieldset>
          )}
    </>
  );

  const zebraValue = (v: number) =>
    zSpec.scale === 255 ? String(v) : v > 100 && zSpec.brand === "sony" ? "100+" : `${v} %`;
  const zebraLevelSelect = (slot: "z1" | "z2") => {
    const spec = slot === "z1" ? zSpec.z1 : zSpec.z2!;
    return (
      <div>
        <label htmlFor={`zebra-${slot}`}>{t.zebraNames[zSpec.brand][slot]}</label>
        <select {...sel(`zebra-${slot}`)} value={String(zl[slot])} onChange={(e) => setZl({ [slot]: Number(e.target.value) })}>
          {spec.levels.map((v) => (
            <option key={v} value={String(v)}>{zebraValue(v)}</option>
          ))}
        </select>
      </div>
    );
  };
  const g_custom = (
    <>
{/* Custom modes */}
          <fieldset className="group">
            <legend>{t.customMode}</legend>
            <div className="grid2">
              <div>
                <label htmlFor="slot">{t.customSlot}</label>
                <select {...sel("slot")} value={slot} onChange={(e) => pickSlot(e.target.value as (typeof SLOTS)[number])}>
                  {SLOTS.map((id) => (
                    <option key={id} value={id}>{customs[id] ? `${id} – ${customs[id].name}` : `${id} – ${t.customEmpty}`}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="slotname">{t.customName}</label>
                <input id="slotname" className="control" type="text" maxLength={24} value={slotName} placeholder={current?.name ?? slot} onChange={(e) => setSlotName(e.target.value)} />
              </div>
            </div>
            <div className="custom-row">
              <button type="button" className="btn-ghost" onClick={saveCustom}>{t.customSave}</button>
              <button type="button" className="btn-ghost" disabled={!current} onClick={loadCustom}>{t.customLoad}</button>
              <button type="button" className="btn-ghost" disabled={!current} onClick={renameCustom}>{t.customRename}</button>
              <button type="button" className="btn-ghost" disabled={!current} onClick={clearCustom}>{t.customClear}</button>
            </div>
            <div className="custom-row">
              <button type="button" className="btn-ghost" disabled={!Object.keys(customs).length} onClick={exportCustoms}>⬇ {t.customExport}</button>
              <button type="button" className="btn-ghost" onClick={() => importRef.current?.click()}>⬆ {t.customImport}</button>
              <input ref={importRef} type="file" accept="application/json,.json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) importCustoms(f); e.target.value = ""; }} />
            </div>
            <p className="note">{t.customFileTip}</p>
            {customMsg ? (
              <p className="ok">{customMsg}</p>
            ) : current ? (
              <p className="note">{fill(t.customInfo, new Date(current.saved).toLocaleString(lang))}</p>
            ) : (
              <p className="note">{t.customTip}</p>
            )}
          </fieldset>
    </>
  );
  const g_assist = (
    <>
{/* Monitor assists */}
          <fieldset className="group">
            <legend>{t.assist}</legend>
            <label htmlFor="zebra">{t.zebra}</label>
            <select {...sel("zebra")} value={zMode} onChange={(e) => setZebraMode(e.target.value as ZebraMode)}>
              <option value="off">{t.zebraOff}</option>
              <option value="z1">{t.zebraNames[zSpec.brand].z1}</option>
              {zSpec.z2 && <option value="z2">{t.zebraNames[zSpec.brand].z2}</option>}
              {zSpec.both && <option value="z12">{t.zebraNames[zSpec.brand].z1} + {t.zebraNames[zSpec.brand].z2}</option>}
            </select>
            {zMode !== "off" && (
              <div className="grid2">
                {(zMode === "z1" || zMode === "z12") && zebraLevelSelect("z1")}
                {(zMode === "z2" || zMode === "z12") && zSpec.z2 && zebraLevelSelect("z2")}
                {zMode === "z2" && zSpec.z2?.widths && zSpec.z2.widths.length > 1 && (
                  <div>
                    <label htmlFor="zebra-w">{t.zebraRange}</label>
                    <select {...sel("zebra-w")} value={String(zl.w)} onChange={(e) => setZl({ w: Number(e.target.value) })}>
                      {zSpec.z2.widths.map((v) => (
                        <option key={v} value={String(v)}>±{v}{zSpec.scale === 100 ? " %" : ""}</option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            )}
            {zMode !== "off" && <p className="note">{t.zebraTips[zSpec.brand]}</p>}

            <div className="checks">
              <label className="check">
                <input type="checkbox" id="wfm" checked={wfmOn} onChange={(e) => setWfmOn(e.target.checked)} />
                WFM
              </label>
              <label className="check">
                <input type="checkbox" id="histogram" checked={histogram} onChange={(e) => setHistogram(e.target.checked)} />
                {t.histogram}
              </label>
              <label className="check">
                <input type="checkbox" id="falsecolor" checked={falseColor} onChange={(e) => setFalseColor(e.target.checked)} />
                {t.falseColor}
              </label>
              <label className="check">
                <input type="checkbox" id="peaking" checked={peaking} onChange={(e) => setPeaking(e.target.checked)} />
                {t.peaking}
              </label>
            </div>
            {wfmOn && (
              <div className="seg" role="radiogroup" aria-label="WFM">
                {(["wave", "vector"] as const).map((k) => (
                  <label key={k} className={`seg-item ${wfmType === k ? "is-on" : ""}`}>
                    <input type="radio" name="wfmtype" id={`wfm-${k}`} checked={wfmType === k} onChange={() => setWfmType(k)} />
                    {k === "wave" ? "WAVE" : "VECTOR"}
                  </label>
                ))}
              </div>
            )}
            {wfmOn && <p className="note">{wfmType === "wave" ? t.wfmWaveTip : t.wfmVectorTip}</p>}
            {falseColor && <p className="note">{t.fcLegend}</p>}
            {peaking && <p className="note">{t.peakingTip}</p>}

            <label className="check">
              <input type="checkbox" id="frameon" checked={frameOn} onChange={(e) => setFrameOn(e.target.checked)} />
              {t.frameMarker}
            </label>
            {frameOn && (
              <>
                {frameMarkers.slice(0, markerCount).map((m, i) => (
                  <div key={i} className="marker-row">
                    <label className="check">
                      <input type="checkbox" id={`marker${i}`} checked={m.on} onChange={(e) => setMarker(i, { on: e.target.checked })} />
                      {markerCount > 1 ? fill(t.markerN, i + 1) : t.frameAspect}
                    </label>
                    <select {...sel(`markerratio${i}`)} aria-label={t.frameAspect} value={m.ratio} disabled={!m.on} onChange={(e) => setMarker(i, { ratio: e.target.value as FrameRatioId })}>
                      {FRAME_RATIOS.map((r) => (
                        <option key={r.id} value={r.id}>{r.label}</option>
                      ))}
                    </select>
                    <select {...sel(`markercolor${i}`)} aria-label={t.frameColor} value={m.color} disabled={!m.on} onChange={(e) => setMarker(i, { color: e.target.value as FrameColor })}>
                      {(Object.keys(FRAME_COLORS) as FrameColor[]).map((c) => (
                        <option key={c} value={c}>{t.colors[c]}</option>
                      ))}
                    </select>
                  </div>
                ))}
                <div className="marker-row">
                  <label htmlFor="framemask">{t.frameMask}</label>
                  <select {...sel("framemask")} value={String(frameMask)} onChange={(e) => setFrameMask(Number(e.target.value))}>
                    {[0, 25, 50, 75, 100].map((v) => (
                      <option key={v} value={String(v)}>{v} %</option>
                    ))}
                  </select>
                </div>
                <p className="note">{markerCount > 1 ? fill(t.markerTipMulti, markerCount) : t.markerTipOne}</p>
              </>
            )}
          </fieldset>
    </>
  );
  const g_rec = (
    <>
{/* Recording & movement */}
          {isVideo && (
          <fieldset className="group">
            <legend>{t.rec}</legend>
            <div className="grid2">
              <div>
                <label htmlFor="motion">{t.motion}</label>
                <select {...sel("motion")} value={motion} onChange={(e) => setMotion(e.target.value as typeof motion)}>
                  {(["static", "slow", "fast", "walk", "ronin", "car"] as const).map((k) => (
                    <option key={k} value={k}>{t.motions[k]}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="stab">{t.stab}</label>
                <select {...sel("stab")} value={stab} onChange={(e) => setStab(e.target.value as typeof stab)}>
                  {(["off", "ibis", "eis", "boost"] as const).map((k) => (
                    <option key={k} value={k}>{t.stabs[k]}</option>
                  ))}
                </select>
              </div>
            </div>
            <p className="chip-row">
              <span className="chip">{facts.readout === 0 ? t.globalShutter : fill(t.readout, facts.readout)}</span>
            </p>
            {stabCrop > 1 && <p className="note">{fill(t.stabCrop, stabCrop, Math.round(focal * crop * stabCrop))}</p>}
            {motion === "ronin" && (
              <>
                <div className="grid2">
                  <div>
                    <label htmlFor="ronin">{t.roninModel}</label>
                    <select {...sel("ronin")} value={roninId} onChange={(e) => setRoninId(e.target.value as RoninId)}>
                      {RONINS.map((r) => (
                        <option key={r.id} value={r.id}>{r.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="roninmode">{t.roninMode}</label>
                    <select {...sel("roninmode")} value={roninMode} onChange={(e) => setRoninMode(e.target.value as RoninMode)}>
                      {(Object.keys(RONIN_MODES) as RoninMode[]).map((m) => (
                        <option key={m} value={m}>{t.roninModes[m]}</option>
                      ))}
                    </select>
                  </div>
                </div>
                <p className="chip-row"><span className="chip">{fill(t.roninPayload, ronin.payload)}</span></p>
                <p className="note">{t.roninTip}</p>
                {stab !== "off" && stab !== "ibis" && <p className="warn">{t.roninEis}</p>}
              </>
            )}
            {motion === "walk" && stab === "off" ? (
              <p className="warn">{t.shakeWalk}</p>
            ) : leanDeg >= 1.5 ? (
              <p className="warn">{fill(t.jello, leanDeg.toFixed(1))}</p>
            ) : panSpeed > 0 ? (
              <p className="ok">{t.jelloOk}</p>
            ) : null}

            <div className="grid2">
              <div>
                <label htmlFor="timeline">{t.timeline}</label>
                <select {...sel("timeline")} value={String(timelineFps)} onChange={(e) => setTimelineFps(Number(e.target.value))}>
                  {TIMELINE_RATES.map((f) => (
                    <option key={f} value={String(f)}>{rateLabel(f)}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="resolution">{t.resolution}</label>
                <select {...sel("resolution")} value={res.id} onChange={(e) => setResId(e.target.value as ResolutionId)}>
                  {resolutions.map((r) => (
                    <option key={r.id} value={r.id}>{r.label}</option>
                  ))}
                </select>
              </div>
            </div>
            {tlRatio >= 1.5 ? (
              <p className="ok">{fill(t.slowmo, Math.round((1 / tlRatio) * 100), Math.round(tlRatio * 10) / 10)}</p>
            ) : Math.abs(tlRatio - 1) < 0.002 ? (
              <p className="ok">{t.tlMatch}</p>
            ) : tlRatio < 0.8 ? (
              <p className="warn">{fill(t.tlLower, rateLabel(camRate), rateLabel(timelineFps))}</p>
            ) : (
              <p className="warn">{fill(t.tlConform, rateLabel(camRate), rateLabel(timelineFps))}</p>
            )}
            {fps > facts.maxFps && <p className="warn">{fill(t.fpsLimit, fps, facts.maxFps)}</p>}
            {dualIso && (
              <>
                <p className="chip-row"><span className="chip">{fill(t.dualIso, dualIso.slice(0, -1).join(" / "), dualIso[dualIso.length - 1])}</span></p>
                <Seg label="Dual Native ISO" value={dualMode} onChange={setDualMode} options={[{ v: "auto", l: "AUTO" }, { v: "low", l: `LOW ${dualIso[0]}` }, { v: "high", l: `HIGH ${dualIso[dualIso.length - 1]}` }]} />
                <p className="note">{fill(fxIso[dualMode === "auto" ? "dmAuto" : dualMode === "low" ? "dmLow" : "dmHigh"], dualIso[0], dualIso[dualIso.length - 1])}</p>
                {dualMode === "low" && effIso >= dualIso[dualIso.length - 1] ? (
                  <p className="warn">{fill(fxIso.dmLowWarn, effIso, dualIso[dualIso.length - 1])}</p>
                ) : onSecondBase ? (
                  <p className="ok">{fill(t.dualIsoHigh, activeBase)}</p>
                ) : effIso >= dualIso[1] / 2.5 ? (
                  <p className="note">{fill(t.dualIsoTip, dualIso[0], dualIso[1])}</p>
                ) : null}
              </>
            )}

            <div className="grid2">
              <div>
                <label htmlFor="container">{t.fileFormat}</label>
                <select {...sel("container")} value={container.id} onChange={(e) => setContainerId(e.target.value)}>
                  {containers.map((c) => (
                    <option key={c.id} value={c.id}>{c.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="codec">{t.codec}</label>
                <select {...sel("codec")} value={codec} onChange={(e) => setCodecId(e.target.value as CodecId)}>
                  {CODECS.filter((c) => container.codecs.includes(c.id)).map((c) => (
                    <option key={c.id} value={c.id}>{c.label}</option>
                  ))}
                </select>
              </div>
            </div>
            {container.id === "mp4lite" && <p className="note">{t.mp4LiteTip}</p>}
            <p className="levels">{fill(t.dataRate, mbps, ((mbps * 60) / 8 / 1000).toFixed(1))}</p>
            <p className="note">
              {t.recTime}: {[128, 256, 512, 1000].map((gb) => `${gb === 1000 ? "1 TB" : `${gb} GB`} ≈ ${formatMinutes(minutesOn(gb, mbps))}`).join(" · ")}
            </p>
            <p className="eyebrow">{t.cardSlots}</p>
            <ul className="slots">
              {[...new Set(slotsFor(camera))].map((m) => {
                const cls = mediaClass(m, mbps);
                const n = slotsFor(camera).filter((x) => x === m).length;
                return (
                  <li key={m} className={cls ? "ok" : "warn"}>
                    {n > 1 ? `${n}× ` : ""}{MEDIA[m].label}: {cls ? `✓ ${fill(t.cardNeeds, cls)}` : `✗ ${t.cardTooSlow}`}
                  </li>
                );
              })}
            </ul>
            {res.id === "og" && <p className="note">{t.ogTip}</p>}
          </fieldset>
          )}
    </>
  );
  const g_tech = (
    <>
{/* Flash, shutter, dynamic range (photo) */}
          {!isVideo && (
          <fieldset className="group">
            <legend>{t.flashTech}</legend>
            <div className="grid2">
              <div>
                <label htmlFor="flash">{t.flash}</label>
                <select {...sel("flash")} value={syncLimit ? flashMode : "off"} disabled={!syncLimit} onChange={(e) => setFlashMode(e.target.value as typeof flashMode)}>
                  {(["off", "ttl", "hss"] as const).map((k) => (
                    <option key={k} value={k}>{t.flashModes[k]}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="shuttertype">{t.shutterType}</label>
                <select {...sel("shuttertype")} value={shutterType} onChange={(e) => setShutterType(e.target.value as typeof shutterType)}>
                  {shutterOpts.map((k) => (
                    <option key={k} value={k}>{t.shutterTypes[k]}</option>
                  ))}
                </select>
              </div>
            </div>
            {!syncLimit && <p className="note">{t.noFlash}</p>}
            {syncLimit && flashMode !== "off" && (
              <>
                {syncBad ? (
                  <p className="warn warn-strong">{fill(t.syncWarn, formatShutter(effShutter), formatShutter(syncLimit))}</p>
                ) : flashMode === "ttl" ? (
                  <p className="ok">{fill(t.syncOk, formatShutter(syncLimit))}</p>
                ) : (
                  <p className="note">{t.hssNote}</p>
                )}
                <p className="note">{t.fillTip}</p>
                {shutterType === "e" && !facts.eFlash && <p className="warn">{t.flashESh}</p>}
              </>
            )}
            {shutterType === "e" &&
              (facts.readout === 0 ? (
                <p className="ok">{t.eGlobal}</p>
              ) : banding ? (
                <p className="warn">{fill(t.banding, bands, 2 * mains)}</p>
              ) : (
                <p className="note">{fill(t.eRolling, facts.readout)}</p>
              ))}

            <p className="levels">{fill(t.dr, sceneDR, camDR.toFixed(1))}</p>
            {sceneDR <= camDR + brGain ? (
              <p className="ok">{brGain > 0 ? fill(t.bracketGain, brGain) : t.drOk}</p>
            ) : (
              <p className="warn">{fill(t.drOver, (sceneDR - camDR - brGain).toFixed(1))}</p>
            )}
            <label htmlFor="bracket">{t.bracket}</label>
            <select {...sel("bracket")} value={bracketId} onChange={(e) => setBracketId(e.target.value as typeof bracketId)}>
              {(["off", "3x1", "5x1", "3x2", "5x2"] as const).map((k) => (
                <option key={k} value={k}>{t.brackets[k]}</option>
              ))}
            </select>
            {brN > 1 && <p className="note">{fill(t.bracketTimes, brTimes.join(" · "))}</p>}

            {(starScene || effShutter >= 1) && (
              <>
                <p className="note">{fill(t.stars, formatShutter(rule500), formatShutter(npf))}</p>
                {effShutter > npf && effShutter >= 1 && starScene && <p className="warn">{fill(t.starsWarn, formatShutter(effShutter))}</p>}
                {astroScene && (
                  <>
                    {effShutter <= npf ? <p className="ok">{fill(fxIso.astroOk, formatShutter(effShutter), formatShutter(npf))}</p> : null}
                    {exposureDelta < -1 ? <p className="warn">{fxIso.astroDark}</p> : exposureDelta > 1.2 ? <p className="warn">{fxIso.astroBright}</p> : null}
                    <p className="note">{fxIso.astroTip}</p>
                    <button type="button" className="btn-primary" onClick={milkyWay}>{fxIso.astroBtn}</button>
                  </>
                )}
              </>
            )}
            {effShutter >= 0.5 && <p className="note">{fill(t.longExp, formatShutter(effShutter))}</p>}
            {ndStops > 0 && (
              <p className="note">
                {fill(
                  t.ndCalc,
                  formatShutter(correctShutter(scene.ev + boost - (cplOn ? CPL_LOSS : 0), aperture, pIso)),
                  formatShutter(correctShutter(sceneEV, aperture, pIso))
                )}
              </p>
            )}
          </fieldset>
          )}
    </>
  );
  const g_video = (
    <>
{/* Video */}
          {isVideo && (
          <fieldset className="group">
            <legend>{t.video}</legend>
            <div className="grid2">
              <div>
                <label htmlFor="system">{t.videoSystem}</label>
                <select {...sel("system")} value={vSystem} onChange={(e) => {
                  const s = e.target.value as VideoSystem;
                  changeVideo(s, DEFAULT_FPS[s]);
                }}>
                  <option value="PAL">PAL (50 Hz)</option>
                  <option value="NTSC">NTSC (60 Hz)</option>
                </select>
              </div>
              <div>
                <label htmlFor="fps">{t.frameRate}</label>
                <select {...sel("fps")} value={String(fps)} onChange={(e) => changeVideo(vSystem, Number(e.target.value))}>
                  {VIDEO_SYSTEMS[vSystem].fps.map((f) => (
                    <option key={f} value={String(f)}>{f === 24 && vSystem === "NTSC" ? "24p (23.98)" : `${f}p`}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="shutter">{t.shutter}</label>
                <select {...sel("shutter")} value={String(shutter)} onChange={(e) => setShutter(Number(e.target.value))}>
                  {videoShutters(vSystem, fps).map((s) => (
                    <option key={s} value={String(s)}>{formatShutter(s)}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="iso">ISO</label>
                <select {...sel("iso")} value={isoAuto ? "auto" : String(Math.max(iso, lowestIso))} onChange={(e) => {
                  if (e.target.value === "auto") setIsoAuto(true);
                  else {
                    setIsoAuto(false);
                    setIso(Number(e.target.value));
                  }
                }}>
                  <option value="auto">{t.isoAuto}</option>
                  {isoChoices.map((v) => (
                    <option key={v} value={String(v)}>{v < stdMinIso ? `L ${v} (${fxIso.isoExtShort})` : v}</option>
                  ))}
                </select>
              </div>
            </div>
            {isoInfoLines(true).map((l) => <p key={l} className="note iso-info">{l}</p>)}
            {!isoAuto && effIso < stdMinIso && <p className="warn">{fill(fxIso.isoExt, effIso, stdMinIso)}</p>}
            <p className={on180 ? "ok" : "note"}>{on180 ? "✓ " : ""}{fill(t.rule180, Math.round(1 / ideal))}</p>

            <label htmlFor="profile">{t.profile}</label>
            <select {...sel("profile")} value={logProfile ? profileId : "standard"} onChange={(e) => setProfileId(e.target.value)}>
              <option value="standard">{t.standard}</option>
              {logs.map((x) => (
                <option key={x.id} value={x.id}>{x.name === "Log" && !camera ? t.logGeneric : x.name}</option>
              ))}
            </select>
            {logProfile ? (
              <>
                <label htmlFor="lut">{t.lutMonitor}</label>
                <select {...sel("lut")} value={lutValue} onChange={(e) => setLutId(e.target.value)}>
                  <option value="none">{t.lutNone}</option>
                  <optgroup label={t.lutMaker}>
                    {makerLuts.map((x) => (
                      <option key={x.id} value={x.id}>{x.name}</option>
                    ))}
                  </optgroup>
                  <optgroup label={t.lutCreative}>
                    {CREATIVE_LUTS.map((x) => (
                      <option key={x.id} value={x.id}>{t[x.id]}</option>
                    ))}
                  </optgroup>
                </select>
                {lutNone && <p className="note">{t.lutNoneTip}</p>}
                <p className="note">{fill(t.logTip, minIso)}</p>
              </>
            ) : (
              styleSelect("vstyle")
            )}

            <label htmlFor="wb">{t.wb}</label>
            <select {...sel("wb")} value={wbMode} onChange={(e) => setWbMode(e.target.value as WbMode)}>
              {WB_MODES.map((m) => (
                <option key={m} value={m}>{(t.wbModes as Record<string, string>)[m]}</option>
              ))}
            </select>
            {wbMode === "kelvin" && (
              <>
                <div className="row-label">
                  <label htmlFor="wbK">Kelvin</label>
                  <output htmlFor="wbK">{wbK} K</output>
                </div>
                <input id="wbK" className="kelvin kelvin-wb" type="range" min={2500} max={10000} step={100} value={wbK} onChange={(e) => setWbK(Number(e.target.value))} />
              </>
            )}

            {flicker && <p className="warn">{fill(t.flicker, vSystem === "PAL" ? "1/50, 1/100" : "1/60, 1/120", mains)}</p>}
            {isoAuto && (
              <>
                <label htmlFor="isocap">{t.isoCap}</label>
                <select {...sel("isocap")} value={String(autoMax === camMaxIso ? 0 : autoMax)} onChange={(e) => setIsoCap(Number(e.target.value))}>
                  <option value="0">{fill(t.isoCapAuto, camMaxIso)}</option>
                  {capChoices.map((v) => (
                    <option key={v} value={String(v)}>{v}</option>
                  ))}
                </select>
                <p className="note">{t.isoCapNote}</p>
              </>
            )}
            {isoAuto && auto.atLimit && (
              <p className="warn warn-strong">
                {auto.iso >= autoMax && autoMax < camMaxIso ? fill(t.isoCapHit, autoMax) : fill(t.isoLimit, auto.iso >= autoMax ? autoMax : auto.display)}
              </p>
            )}
          </fieldset>
          )}
    </>
  );
  const g_audio = (
    <>
{/* Audio */}
          {isVideo && (
          <fieldset className="group">
            <legend>{t.audio}</legend>
            <div className="audio-col">
            <div className="art-wrap">
              {MIC_PHOTOS[mic.id] ? <GearPhotoView photo={MIC_PHOTOS[mic.id]} label={`${mic.brand} ${mic.name}`} lang={lang} /> : <MicArt mic={mic} />}
            </div>
            <label htmlFor="mic">{t.mic}</label>
            <select {...sel("mic")} value={micId} onChange={(e) => setMicId(e.target.value)}>
              <optgroup label={`★ ${t.myMics}`}>
                {MICS.filter((x) => x.mine).map((x) => (
                  <option key={x.id} value={x.id}>{x.brand} {x.name}</option>
                ))}
              </optgroup>
              <option value="internal">{t.builtIn}{camera ? ` – ${camera.brand} ${camera.model}` : ""}</option>
              {MIC_BRANDS.map((b) => (
                <optgroup key={b} label={b}>
                  {MICS.filter((x) => x.brand === b && !x.mine).map((x) => (
                    <option key={x.id} value={x.id}>{x.brand} {x.name}</option>
                  ))}
                </optgroup>
              ))}
            </select>
            <p className="chip-row">
              <span className="chip">{typeLabel}</span>
              <span className="chip">{fill(t.micDistance, formatMeters(audio.distanceM * 1000))}</span>
            </p>
            {mic.pat && (
              <>
                <label htmlFor="micpat">{t.pattern}</label>
                <select {...sel("micpat")} value={pattern ?? ""} onChange={(e) => setPatternId(e.target.value as PatternId)}>
                  {mic.pat.map((x) => (
                    <option key={x} value={x}>{t.pat[x]}</option>
                  ))}
                </select>
                {pattern === "rear" && <p className="note">{t.rearTip}</p>}
              </>
            )}
            <label htmlFor="channels">{t.channels2}</label>
            <select {...sel("channels")} value={isStereo ? "stereo" : "mono"} onChange={(e) => pickChannels(e.target.value as "stereo" | "mono")}>
              <option value="stereo" disabled={!canStereo}>{t.stereo}{canStereo ? "" : ` – ${t.notAvailable}`}</option>
              <option value="mono">{t.mono}</option>
            </select>
            <p className="note">
              {!canStereo ? t.monoOnly : mic.stereo === "split" ? (isStereo ? t.stereoSplit : t.monoMerged) : mic.stereo === "pattern" ? (isStereo ? t.stereoPattern : t.monoPattern) : isStereo ? t.stereoInternal : t.monoInternal}
            </p>
            {noAudio && <p className="warn">{t.noAudioCam}</p>}
            {shoeBad && <p className="warn">{fill(t.shoeWarn, `${mic.brand} ${mic.name}`, mic.shoe!)}</p>}
            {(mic.float32 || mic.nc || mic.safety || mic.onboard) && (
              <div className="checks">
                {mic.float32 && (
                  <label className="check">
                    <input type="checkbox" id="f32" checked={float32} onChange={(e) => setFloat32(e.target.checked)} />
                    {t.f32}
                  </label>
                )}
                {mic.nc && (
                  <label className="check">
                    <input type="checkbox" id="micnc" checked={noiseCancel} onChange={(e) => setNoiseCancel(e.target.checked)} />
                    {t[mic.nc]}
                  </label>
                )}
                {mic.safety && (
                  <label className="check">
                    <input type="checkbox" id="safety" checked={safetyOn} onChange={(e) => setSafetyOn(e.target.checked)} />
                    {mic.f32cam ? t.dmsBackup : fill(t.safety, mic.safety)}
                  </label>
                )}
                {mic.onboard && (
                  <label className="check">
                    <input type="checkbox" id="onboard" checked={onboard} onChange={(e) => setOnboard(e.target.checked)} />
                    {t.onboard}
                  </label>
                )}
              </div>
            )}
            {mic.float32 && <p className={f32On ? "ok" : "note"}>{f32On ? (mic.f32cam ? t.f32cam : t.float32) : t.f32off}</p>}
            {mic.onboard && onboard && <p className="note">{t.onboardOn}</p>}
            {mfx && (
              <div className="fx-box">
                <p className="eyebrow">{fx.micFx}</p>
                <p className="chip-row">
                  <span className="chip">{fill(fx.conn, connLabel(mfx.conn, lang))}</span>
                  <span className="chip">
                    {{ plugin: fx.pwPlugin, battery: fx.pwBattery, phantom: fx.pwPhantom, shoe: fx.pwShoe, aa: fx.pwAa }[mfx.power]}
                    {mfx.hours ? ` · ${fill(fx.hours, mfx.hours)}` : ""}
                  </span>
                  {mfx.range && <span className="chip">{fill(fx.range, mfx.range)}</span>}
                  {mfx.gainAssist && <span className="chip">{fx.gainAssist}</span>}
                  {mfx.monitor && <span className="chip">{fx.monitor}</span>}
                  {mfx.usb && <span className="chip">{fx.usb}</span>}
                  {mfx.timecode && <span className="chip">{fx.timecode}</span>}
                  {mfx.mute && <span className="chip">{fx.mute}</span>}
                  {mfx.autoPower && <span className="chip">{fx.autoPower}</span>}
                  {mfx.phone && <span className="chip">{fx.phone}</span>}
                  {mfx.safetyCh && <span className="chip">{fill(fx.safetyChip, mfx.safetyCh)}</span>}
                </p>
                {mfx.lowCut && (
                  <>
                    <label>{mfx.lcWind ? fx.windSw : fx.lowCutSw}</label>
                    <Seg label={mfx.lcWind ? fx.windSw : fx.lowCutSw} value={mLc} onChange={setMicLc} options={[{ v: 0, l: mfx.lcWind ? "OFF" : fx.off }, ...mfx.lowCut.map((hz, i) => ({ v: hz, l: mfx.lcNames?.[i] ?? `${hz} Hz` }))]} />
                  </>
                )}
                {mfx.pad && (
                  <>
                    <label>{fx.padSw}</label>
                    <Seg label={fx.padSw} value={mPad} onChange={setMicPad} options={[{ v: 0, l: "0 dB" }, ...mfx.pad.map((d) => ({ v: d, l: `${d} dB` }))]} />
                  </>
                )}
                {mfx.noiseCut && (
                  <>
                    <label>{fx.noiseSw}</label>
                    <Seg label={fx.noiseSw} value={mNc} onChange={setMicNc} options={[{ v: 0, l: "OFF" }, ...mfx.noiseCut.names.map((n, i) => ({ v: i + 1, l: n }))]} />
                  </>
                )}
                {mfx.steps && (
                  <>
                    <label>{mfx.lcWind ? "GAIN" : fx.stepSw}</label>
                    <Seg label={fx.stepSw} value={mStep} onChange={setMicStep} options={mfx.steps.map((d) => ({ v: d, l: `${d > 0 ? "+" : ""}${d}` }))} />
                  </>
                )}
                {mfx.dial && (
                  <>
                    <div className="row-label">
                      <label htmlFor="micdial">{fx.dialSw}</label>
                      <output htmlFor="micdial">{mDial > 0 ? "+" : ""}{mDial} dB</output>
                    </div>
                    <input id="micdial" type="range" min={mfx.dial[0]} max={mfx.dial[1]} step={1} value={mDial} onChange={(e) => setMicDial(Number(e.target.value))} />
                  </>
                )}
                {mfx.micLim && (
                  <>
                    <label>{fx.limSwMic}</label>
                    <Seg label={fx.limSwMic} value={mLim} onChange={setMicLimSw} options={mfx.micLim.map((n) => ({ v: n, l: n }))} />
                  </>
                )}
                {mfx.boost && (
                  <div className="checks">
                    <label className="check">
                      <input type="checkbox" id="micboost" checked={micBoost} onChange={(e) => setMicBoost(e.target.checked)} />
                      {fx.boostSw}
                    </label>
                  </div>
                )}
                {mLc >= 150 && <p className="note">{mfx.lcWind ? fx.windTip : fx.lc150}</p>}
                {mNc > 0 && <p className="note">{fx.noiseTip}</p>}
                {mLim !== "OFF" && <p className="note">{fx.micLimTip}</p>}
                {mfx.dial && mDial !== 0 && <p className="note">{fx.dialTip}</p>}
                {mfx.cam && (
                  <>
                    <p className="eyebrow">{fx.camHead}</p>
                    <p className="chip-row">{mfx.cam.map((k) => <span key={k} className="chip">{fx.camKeys[k]}</span>)}</p>
                  </>
                )}
                {mfx.app && (
                  <>
                    <p className="eyebrow">{fx.appHead}</p>
                    <p className="chip-row">{mfx.app.map((k) => <span key={k} className="chip">{fx.appKeys[k]}</span>)}</p>
                  </>
                )}
                {micBoost && mfx.boost && <p className="note">{fx.boostTip}</p>}
                {mfx.pad && !mPad && SOURCES[sourceId].spl >= 88 && <p className="warn">{fx.padTip}</p>}
                {mfx.power === "phantom" && <p className="note">{fx.phantomTip}</p>}
                {mfx.phone && <p className="note">{fx.phoneTip}</p>}
                {mfx.range && subjectM > mfx.range * 0.6 && <p className="warn">{fill(fx.rangeTip, formatMeters(subjectM * 1000))}</p>}
                <p className="note fx-approx">{fx.approx}</p>
              </div>
            )}
            </div>

            <div className="audio-col">
            <label htmlFor="source">{t.source}</label>
            <select {...sel("source")} value={sourceId} onChange={(e) => setSourceId(e.target.value as SourceId)}>
              {(Object.keys(SOURCES) as SourceId[]).map((k) => (
                <option key={k} value={k}>{t[`src_${k}` as const]}</option>
              ))}
            </select>

            <div className="row-label">
              <label htmlFor="gain">{t.gain}</label>
              <output htmlFor="gain">{effGain > 0 ? "+" : ""}{effGain} dB</output>
            </div>
            <input id="gain" type="range" min={-12} max={30} step={1} value={effGain} disabled={autoLevel} onChange={(e) => setGain(Number(e.target.value))} />
            <div className="checks">
              <label className="check">
                <input type="checkbox" id="autolevel" checked={autoLevel} onChange={(e) => setAutoLevel(e.target.checked)} />
                {t.autoLevel}
              </label>
              <label className="check">
                <input type="checkbox" id="limiter" checked={limiter} onChange={(e) => setLimiter(e.target.checked)} />
                {t.limiter}
              </label>
              <label className="check">
                <input type="checkbox" id="lowcut" checked={lowCut} onChange={(e) => setLowCut(e.target.checked)} />
                {t.lowCut}
              </label>
            </div>

            <p className="levels">{fill(t.levelLine, Math.round(audio.avg), Math.round(audio.peak))}</p>
            {ch3 && ch4 && (
              <div className="channels">
                <p className="eyebrow">{t.channels}</p>
                {([[t.ch12, audio], [t.ch3, ch3], [t.ch4, ch4]] as const).map(([label, lv]) => (
                  <p key={label} className={lv.clip || lv.overdriven ? "warn" : "levels-sm"}>
                    {fill(t.chLine, label, Math.round(lv.avg))}{lv.clip || lv.overdriven ? ` · ${t.chClip}` : ""}
                  </p>
                ))}
              </div>
            )}
            {quality && (
              <p className={quality === "good" ? "ok" : quality === "fair" ? "note" : "warn"}>
                {t.intelligibility}: {t[`q_${quality}` as const]}
              </p>
            )}
            {audio.f32over ? (
              <p className="note">{t.f32over}</p>
            ) : audio.clip ? (
              <p className="warn warn-strong">{t.clip}</p>
            ) : audio.overdriven ? (
              <p className="warn warn-strong">{t.overdriven}</p>
            ) : audio.avg < -36 ? (
              <p className="warn">{t.tooQuiet}</p>
            ) : tooNoisy ? (
              <p className="warn">{t.noisy}</p>
            ) : (
              <p className="ok">{t.goodLevel}</p>
            )}
            {audio.limiting && !audio.overdriven && <p className="note">{t.limiting}</p>}
            {safetyPeak !== null && (
              <p className={safetyPeak < 0 ? "ok" : "warn"}>{fill(safetyPeak < 0 ? t.safetyOk : t.safetyBad, safetyPeak)}</p>
            )}
          </div>
          </fieldset>
          )}
    </>
  );
  const g_filters = (
    <>
{/* Filters */}
          <fieldset className="group">
            <legend>{t.filters}</legend>
            <label htmlFor="nd">{t.nd}</label>
            <select {...sel("nd")} value={ndId} onChange={(e) => setNdId(e.target.value)}>
              {ND_FILTERS.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.id === "none" ? t.none : n.id === "vnd" ? t.ndVariable : `${n.label} (${fill(t.stops, n.stops)})`}
                </option>
              ))}
            </select>
            {ndId === "vnd" && (
              <>
                <div className="row-label">
                  <label htmlFor="vnd">{t.ndVariable}</label>
                  <output htmlFor="vnd">{fill(t.stops, vnd)}</output>
                </div>
                <input id="vnd" type="range" min={1} max={9} step={0.5} value={vnd} onChange={(e) => setVnd(Number(e.target.value))} />
              </>
            )}
            <div className="checks">
              <label className="check">
                <input type="checkbox" id="cpl" checked={cplOn} onChange={(e) => setCplOn(e.target.checked)} />
                {t.cpl}
              </label>
              <label className="check">
                <input type="checkbox" id="uv" checked={uvOn} onChange={(e) => setUvOn(e.target.checked)} />
                {t.uv}
              </label>
            </div>
            {cplOn && (
              <>
                <div className="row-label">
                  <label htmlFor="cplRot">{t.cplRotation}</label>
                  <output htmlFor="cplRot">{cplRot}°</output>
                </div>
                <input id="cplRot" type="range" min={0} max={90} value={cplRot} onChange={(e) => setCplRot(Number(e.target.value))} />
              </>
            )}
            {filterStops > 0 && <p className="note">{fill(t.filterLoss, Math.round(filterStops * 10) / 10)}</p>}
          </fieldset>
    </>
  );
  const g_noise = (
    <>
{/* Image noise & ETTR */}
          <fieldset className="group">
            <legend>{fx.nzHead}</legend>
            <Seg label={fx.nzOn} value={noiseOn ? "on" : "off"} onChange={(v) => setNoiseOn(v === "on")} options={[{ v: "on", l: `${fx.nzOn}: ON` }, { v: "off", l: "OFF" }]} />
            <p className={noiseOn ? "note" : "warn"}>{noiseOn ? fx.nzStateOn : fx.nzStateOff}</p>
            <div className="checks">
              <label className="check">
                <input type="checkbox" id="ettrpost" checked={ettrPost} onChange={(e) => setEttrPost(e.target.checked)} />
                {fx.nzEttr}
              </label>
            </div>
            {underEV >= 0.5 && <p className="warn">{fill(fx.nzUnder, underEV.toFixed(1))}</p>}
            {clipping && <p className="warn">{fill(fx.nzClip, clipHeadroom)}</p>}
            {ettrPost && overEV >= 0.5 && !clipping && <p className="ok">{fill(fx.nzEttrGood, overEV.toFixed(1))}</p>}
            {isVideo && activeLog && <p className="note">{fx.nzEttrTip}</p>}
            {isVideo && activeLog && <p className="note"><b>{fx.nzLog}</b></p>}
          </fieldset>
    </>
  );
  const g_btn = (
    <>
<button type="button" className="btn-primary" onClick={exposeCorrectly}>
            {t.autoExpose}
          </button>
    </>
  );

  type TabId = "cam" | "light" | "image" | "audio" | "assist" | "rec" | "custom";
  const SHORT: Record<string, { light: string; assist: string; rec: string }> = {
    de: { light: "Licht", assist: "Hilfen", rec: "Aufnahme" },
    bs: { light: "Svjetlo", assist: "Pomoći", rec: "Snimanje" },
    sr: { light: "Svetlo", assist: "Pomoći", rec: "Snimanje" },
    hr: { light: "Svjetlo", assist: "Pomoći", rec: "Snimanje" },
    en: { light: "Light", assist: "Assists", rec: "Recording" },
    sq: { light: "Drita", assist: "Ndihmës", rec: "Regjistrimi" },
    tr: { light: "Işık", assist: "Yardımcılar", rec: "Kayıt" },
    es: { light: "Luz", assist: "Asistentes", rec: "Grabación" },
    fr: { light: "Lumière", assist: "Assistants", rec: "Enregistrement" },
    ru: { light: "Свет", assist: "Помощники", rec: "Запись" },
    ja: { light: "光", assist: "アシスト", rec: "記録" },
    zh: { light: "灯光", assist: "辅助", rec: "录制" },
    ko: { light: "조명", assist: "보조", rec: "녹화" },
  };
  const short = SHORT[lang] ?? SHORT.en;
  const tabs: { id: TabId; label: string }[] = [
    { id: "cam", label: t.camera },
    { id: "light", label: short.light },
    { id: "image", label: isVideo ? t.video : t.photo },
    ...(isVideo ? [{ id: "audio" as TabId, label: t.audio }] : []),
    { id: "assist", label: short.assist },
    ...(isVideo ? [{ id: "rec" as TabId, label: short.rec }] : []),
    { id: "custom", label: "C1–C4" },
  ];
  const tab: TabId = tabs.some((x) => x.id === tabPick) ? tabPick : "cam";

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true" />
          <div className="brand-text">
            <span className="brand-name" lang="en">Mustafi Studio</span>
            <h1 className="brand-title">{t.appTitle}</h1>
          </div>
        </div>
        <div className="topbar-tools">
          <Seg
            label="View"
            value="modern"
            onChange={(v) => {
              if (v !== "classic") return;
              try { localStorage.setItem("video-sim-view", "classic"); } catch { /* ignore */ }
              window.location.href = "./klassisch/";
            }}
            options={[
              { v: "modern", l: (VIEW_NAMES[lang] ?? VIEW_NAMES.en)[0] },
              { v: "classic", l: (VIEW_NAMES[lang] ?? VIEW_NAMES.en)[1] },
            ]}
          />
          <label className="sr-only" htmlFor="lang">{t.language}</label>
          <select id="lang" className="control control-compact" value={lang} onChange={(e) => setLang(e.target.value as Lang)}>
            {LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>{l.label}</option>
            ))}
          </select>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setTheme(isDark ? "light" : "dark")}
            aria-label={isDark ? t.lightMode : t.darkMode}
            title={isDark ? t.lightMode : t.darkMode}
          >
            {isDark ? "☀" : "☾"}
          </button>
        </div>
      </header>

      <p className="tagline">{isVideo ? t.appTag : t.appTagPhoto}</p>

      <div className="modes" role="tablist" aria-label={`${t.photo} / ${t.video}`}>
        {(["photo", "video"] as const).map((m) => (
          <button
            key={m}
            type="button"
            role="tab"
            aria-selected={shootMode === m}
            className={`mode-tab ${shootMode === m ? "is-active" : ""} mode-${m}`}
            onClick={() => setShootMode(m)}
          >
            <span className="mode-dot" aria-hidden="true" />
            {m === "photo" ? `📷 ${t.photo}` : `🎬 ${t.video}`}
          </button>
        ))}
      </div>

      <main ref={deckRef} className={`deck ${isVideo ? "is-video" : "is-photo"}`} style={{ "--panel": `${(panelFrac * 100).toFixed(1)}%` } as CSSProperties}>
        <section className="deck-stage">
          <Monitor
            mode={shootMode}
            aspect={isVideo ? 16 / 9 : sensor.width / sensor.height}
            meter={{ avg: audio.avg, peak: audio.peak, clip: audio.clip, limiting: audio.limiting, stereo: isStereo }}
            focal={focal}
            aperture={aperture}
            focusM={lensM}
            subjectM={subjectM}
            af={afMonitor}
            frameHeightMM={isVideo ? frameH / stabCrop : sensor.height}
            cocMM={coc}
            subject={subject}
            palette={viewPalette}
            backdrop={backdropKind}
            illu={ILLU}
            photo={usePhoto ? `./${bd!.photo}` : undefined}
            astro={astroScene ? { trailPx: backdropId === "p-star-trails" ? 0 : trailPx } : undefined}
            exposureDelta={shownDelta}
            cast={cast}
            grain={noiseOn ? noiseAmt : 0}
            logView={!!activeLog && lutNone}
            look={look}
            assist={{
              zebras: zebraBands(zSpec, zMode, zl.z1, zl.z2, zWidth),
              falseColor,
              wfm: wfmOn ? wfmType : "off",
              histogram,
              peaking,
              frames: frameOn
                ? activeMarkers.map((m) => ({ ratio: FRAME_RATIOS.find((r) => r.id === m.ratio)!.r, color: FRAME_COLORS[m.color] }))
                : [],
              frameMask: frameMask / 100,
            }}
            skew={leanDeg}
            cpl={cplEffect}
            uv={uvOn}
            label={t.monitor}
            hud={{
              fps: isVideo ? `${fps}p ${vSystem}` : expMode === "A" ? "A" : "M",
              shutter: formatShutter(effShutter),
              iso: useAuto ? `AUTO ${auto.display}` : !isVideo && photoIsoAuto ? `AUTO ${pIsoShown}` : String(effIso),
              focus: formatMeters(lensM * 1000),
              af: afFixed ? "FF" : focusTag(camera, afKind, isVideo),
              profile: activeLog ? `${activeLog.name}${lutTag}` : style === styles[0] ? "" : style.name,
              filters: filterTag,
              wb: `${wbMode === "auto" ? "AWB " : ""}${Math.round(camWbK / 100) * 100}K`,
            }}
          />
          <div className="status-bar">
            <span className="st">{formatShutter(effShutter)}</span>
            <span className="st">f/{aperture}</span>
            <span className="st">ISO {useAuto ? `A ${auto.display}` : !isVideo && photoIsoAuto ? `A ${pIsoShown}` : effIso}{dualIso && dualMode !== "auto" ? ` · ${dualMode.toUpperCase()}` : ""}</span>
            <span className="st">{Math.round(camWbK / 100) * 100}K</span>
            <span className="st">{afFixed ? "FF" : focusTag(camera, afKind, isVideo)}</span>
            {isVideo && <span className="st">{fps}p</span>}
            <span className={`st ${!noiseOn ? "" : noiseLevel === "high" ? "st-bad" : noiseLevel === "mid" ? "st-warn" : "st-ok"}`} title={noiseOn ? fx.nzStateOn : fx.nzStateOff}>{noiseOn ? fx.nzChip[noiseLevel] : fx.nzOffChip}</span>
            {(() => {
              const ev = Math.round(exposureDelta * 10) / 10;
              const sign = ev > 0 ? "+" : "";
              const logEttr = isVideo && !!activeLog;
              const [cls, txt] = clipping
                ? ["st-bad", `${fx.expClip} ${sign}${ev} EV`]
                : ev >= 0.4
                  ? [logEttr && ev <= 2 ? "st-ok" : "st-warn", `${logEttr && ev <= 2 ? "ETTR" : fx.expOver} ${sign}${ev} EV`]
                  : ev <= -0.4
                    ? [ev <= -1.5 ? "st-bad" : "st-warn", `${fx.expUnder} ${ev} EV`]
                    : ["st-ok", fx.expOk];
              return <span className={`st ${cls}`}>{txt}</span>;
            })()}
            {isVideo && <span className={`st ${audio.clip || audio.overdriven ? "st-bad" : quality === "poor" ? "st-warn" : "st-ok"}`}>{Math.round(audio.avg)} dB</span>}
            <button type="button" className="btn-primary btn-noise" onClick={reduceNoise}>{fx.nzBtn}</button>
            {g_btn}
          </div>
          {exposeMsg && (
            <div className="expose-msg" role="status">
              <button type="button" className="expose-close" aria-label="×" onClick={() => setExposeMsg(null)}>×</button>
              <p className="expose-head">{exposeMsg.head}</p>
              <ol>{exposeMsg.lines.map((l, i) => <li key={i}>{l}</li>)}</ol>
            </div>
          )}
          <div className="subject-pick">
            <label htmlFor="subject" className="bg-picker-label">{t.subject}</label>
            <select {...sel("subject")} value={subject} onChange={(e) => {
              const v = e.target.value as SubjectKind;
              setSubject(v);
              if (v === "sky") { selectScene("astro"); setLensM(D_MAX); }
            }}>
              {(["person", "couple", "group1", "group2", "group3", "sky"] as const).map((k) => (
                <option key={k} value={k}>{t.subjects[k]}</option>
              ))}
            </select>
          </div>
          <details className="bg-picker">
            <summary>
              <span className="bg-picker-label">{t.backdrop}</span>
              {bd?.photo && <img className="bg-mini" src={`./${bd.photo.replace("bg/", "bg/thumb/").replace(".jpg", ".webp")}`} alt="" />}
              <span className="bg-picker-name">{backdropId.startsWith("p-") ? t.photoBackdrops[backdropId as (typeof PHOTO_BACKDROPS)[number]] : t.backdrops[backdropId as "auto"]}</span>
            </summary>
            {(["nature", "water", "indoor", "sky"] as (keyof typeof BACKDROP_GROUPS)[]).map((g) => (
              <div key={g} className="bg-group">
                <p className="bg-group-label">{t.bgGroups[g]}</p>
                <div className="bg-strip">
                  {BACKDROP_GROUPS[g].map((k) => (
                    <button key={k} type="button" className={`bg-thumb ${backdropId === k ? "is-on" : ""}`} onClick={() => pickBackdrop(k)} aria-pressed={backdropId === k}>
                      <img src={`./${BACKDROPS[k].photo!.replace("bg/", "bg/thumb/").replace(".jpg", ".webp")}`} alt="" loading="lazy" />
                      <span>{t.photoBackdrops[k]}</span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
            <div className="bg-group">
              <p className="bg-group-label">{t.bgDrawn}</p>
              <div className="bg-drawn">
                {(["auto", "garden", "curtain", "forest"] as const).map((k) => (
                  <button key={k} type="button" className={`bg-chip ${backdropId === k ? "is-on" : ""}`} onClick={() => pickBackdrop(k)} aria-pressed={backdropId === k}>{t.backdrops[k]}</button>
                ))}
              </div>
            </div>
            {(["wedding"] as (keyof typeof BACKDROP_GROUPS)[]).map((g) => (
              <div key={g} className="bg-group">
                <p className="bg-group-label">{t.bgGroups[g]}</p>
                <div className="bg-strip">
                  {BACKDROP_GROUPS[g].map((k) => (
                    <button key={k} type="button" className={`bg-thumb ${backdropId === k ? "is-on" : ""}`} onClick={() => pickBackdrop(k)} aria-pressed={backdropId === k}>
                      <img src={`./${BACKDROPS[k].photo!.replace("bg/", "bg/thumb/").replace(".jpg", ".webp")}`} alt="" loading="lazy" />
                      <span>{t.photoBackdrops[k]}</span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </details>
          <dl className="stats">
            <div><dt>{t.near}</dt><dd>{formatMeters(dof.near)}</dd></div>
            <div><dt>{t.far}</dt><dd>{formatMeters(dof.far)}</dd></div>
            <div><dt>{t.total}</dt><dd>{formatMeters(totalMM)}</dd></div>
            <div><dt>{t.hyperfocal}</dt><dd>{formatMeters(dof.hyperfocal)}</dd></div>
          </dl>
          <details className="side-view" open={sideOpen} onToggle={(e) => setSideOpen((e.target as HTMLDetailsElement).open)}>
            <summary>{t.sharpZone}</summary>
            <PhotoDiagram
              focal={focal}
              aperture={aperture}
              focusM={lensM}
              subjectM={subjectM}
              nearMM={dof.near}
              farMM={dof.far}
              hyperfocalMM={dof.hyperfocal}
              sensorHeightMM={isVideo ? frameH : sensor.height}
              subject={subject}
              aspect={narrow ? 1.6 : 2.9}
              label={t.sharpZone}
              nearLabel={t.near}
              farLabel={t.far}
              illu
            />
          <div className="row-tools">
            {rowsSharp.length > 1 && (
              <span className="chip-row">
                {rowsSharp.map((ok, i) => (
                  <span key={i} className={`chip ${ok ? "chip-ok" : "chip-bad"}`}>
                    {fill(ok ? t.rowOk : t.rowSoft, i + 1)}
                  </span>
                ))}
              </span>
            )}
            <button type="button" className="btn-ghost" disabled={!canHyperfocal} onClick={setHyperfocal}>
              {t.setHyperfocal}
            </button>
          </div>
          </details>
        </section>

        <div
          className="deck-split"
          role="separator"
          aria-orientation="vertical"
          aria-valuemin={25}
          aria-valuemax={60}
          aria-valuenow={Math.round(panelFrac * 100)}
          tabIndex={0}
          title="↔"
          onPointerDown={startDeckDrag}
          onDoubleClick={() => savePanel(0.38)}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft") savePanel(panelFrac + 0.02);
            if (e.key === "ArrowRight") savePanel(panelFrac - 0.02);
          }}
        >
          <span aria-hidden="true" />
        </div>

        <section className="deck-panel">
          <nav className="deck-tabs" role="tablist" aria-label={t.camera} style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}>
            {tabs.map((tb) => (
              <button key={tb.id} type="button" role="tab" aria-selected={tab === tb.id} className={`deck-tab ${tab === tb.id ? "is-on" : ""}`} onClick={() => pickTab(tb.id)}>
                <Icon name={tb.id} />
                <span>{tb.label}</span>
              </button>
            ))}
          </nav>
          <div className="card deck-card" role="tabpanel">
            {tab === "cam" && <>{g_cam}{g_optics}</>}
            {tab === "light" && <>{g_light}{g_filters}</>}
            {tab === "image" && <>{g_photo}{g_video}{g_noise}{g_tech}</>}
            {tab === "audio" && g_audio}
            {tab === "assist" && g_assist}
            {tab === "rec" && g_rec}
            {tab === "custom" && g_custom}
          </div>
        </section>
      </main>

      <footer className="footer">
        <span>© 2026 Mustafi Studio</span>
        <a href="https://github.com/Ado-prog/video-simulator/blob/main/CREDITS-PHOTOS.md" target="_blank" rel="noreferrer">Foto-Credits</a>
        <a href="https://github.com/Ado-prog/video-simulator" target="_blank" rel="noreferrer">{t.sourceCode}</a>
      </footer>
    </div>
  );
}

/** Segmented switch, like the slide switches on the gear. */
const VIEW_NAMES: Record<string, [string, string]> = {
  de: ["Modern", "Klassisch"], bs: ["Moderno", "Klasično"], sr: ["Moderno", "Klasično"], sq: ["Modern", "Klasik"],
  en: ["Modern", "Classic"], tr: ["Modern", "Klasik"], es: ["Moderno", "Clásico"], fr: ["Moderne", "Classique"],
  ru: ["Современный", "Классический"], ja: ["モダン", "クラシック"], zh: ["现代", "经典"], ko: ["모던", "클래식"],
};

function Seg<T extends string | number>({ value, options, onChange, label }: { value: T; options: { v: T; l: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="seg seg-n" role="radiogroup" aria-label={label} style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
      {options.map((o) => (
        <button key={String(o.v)} type="button" role="radio" aria-checked={o.v === value} className={`seg-item ${o.v === value ? "is-on" : ""}`} onClick={() => onChange(o.v)}>
          {o.l}
        </button>
      ))}
    </div>
  );
}

const ICON_PATHS: Record<string, string> = {
  cam: "M4 8h3l2-3h6l2 3h3v11H4z M12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z",
  light: "M12 4v2 M12 18v2 M4 12h2 M18 12h2 M6.3 6.3l1.4 1.4 M16.3 16.3l1.4 1.4 M6.3 17.7l1.4-1.4 M16.3 7.7l1.4-1.4 M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z",
  image: "M4 5h16v14H4z M4 15l4-4 4 4 3-3 5 5 M15.5 9.5a1.5 1.5 0 1 0 0-.01",
  audio: "M12 4a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V7a3 3 0 0 1 3-3z M6 11a6 6 0 0 0 12 0 M12 17v3",
  assist: "M4 7h10 M18 7h2 M4 17h4 M12 17h8 M16 5v4 M10 15v4",
  rec: "M7 3h7l4 4v14H7z M10 7v3 M13 7v3",
  custom: "M7 4h10v16l-5-4-5 4z",
};
function Icon({ name }: { name: string }) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={ICON_PATHS[name]} />
    </svg>
  );
}
