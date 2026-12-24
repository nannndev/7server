// The rack beside the sign-in form. Its lights follow the form: they flicker while you type, sweep
// amber during the check and turn red on an error. On the first start the units are off, and each
// finished field switches its own unit on. Styles: "Login rack" in index.css.
export interface RackUnit { label: string; on: boolean }
interface Props {
  state: 'idle' | 'busy' | 'error';
  /** Changes with every key press. */
  strokes: number;
  /** First start only: one unit per field. Empty while loading, so the rack starts switched off. */
  units?: RackUnit[];
}

const UNITS = 9;
const FIRST = 2; // the labelled units start below two blank ones
const FACES = ['bays', 'mesh', 'bays', 'vents'];

export default function AuthRack({ state, strokes, units }: Props) {
  const allOn = !units || (units.length > 0 && units.every((u) => u.on));
  return (
    <div className="auth-rack" data-state={state} aria-hidden>
      <div className="auth-rack-frame">
        {Array.from({ length: UNITS }, (_, i) => {
          const unit = units?.[i - FIRST];
          const busyLight = strokes > 0 && (strokes * 5 + i * 3) % 7 < 3;
          return (
            <div key={i} className="auth-unit metal" data-on={allOn || unit?.on || undefined} style={{ '--i': i } as React.CSSProperties}>
              <span className="auth-unit-handle" />
              <span className="auth-unit-face" data-face={FACES[i % FACES.length]} />
              {unit && <span className="auth-unit-label">{unit.label}</span>}
              <span className="auth-unit-led" />
              <span className="auth-unit-led" data-dim={!busyLight || undefined} />
            </div>
          );
        })}
      </div>
    </div>
  );
}
