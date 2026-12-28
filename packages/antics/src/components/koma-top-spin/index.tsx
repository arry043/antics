import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react'
import { AnticHost, TAU, clamp, rand, useAnticCanvas, useEnabled, type AnticProps, type Frame } from '../../core'

export interface KomaTopSpinProps extends AnticProps {
  /** The card or bar the tops spin on. */
  children?: ReactNode
  /** Rings painted on the first top, from the rim inwards. */
  colors?: string[]
  /** Rings painted on the other tops. */
  rivalColors?: string[]
  /** How many tops, 1 to 4. Default 2. */
  tops?: number
  /** Width of a top in px. Default 78. */
  size?: number
  /** Seconds a good pull keeps one spinning. Default 9. */
  spinTime?: number
  /** Called when two spinning tops clash. */
  onClash?: () => void
  className?: string
  style?: CSSProperties
}

interface Top {
  x: number
  vx: number
  y: number // height above the edge
  vy: number
  spin: number // 1 is a full-speed pull
  turn: number
  lean: number // 0 upright, about 0.7 lying on its side
  side: number // which way it lies
  phase: number // of the wobble
  roll: number
}

const TOP = 150
const SIDE = 40
const BELOW = 20
const { sin, cos, abs, min, max, hypot, sign, PI, exp } = Math

/**
 * Painted wooden tops on the edge of a card. Pull the string and one whirls up
 * and off along the edge, bounces from end to end, clashes with the other in a
 * shower of sparks, then wobbles and falls over.
 */
export function KomaTopSpin({
  children,
  colors = ['#e23b3b', '#ffd34d', '#1f9d6b', '#fff3d6', '#e23b3b'],
  rivalColors = ['#3557d6', '#fff3d6', '#ff8a3d', '#ffd34d', '#3557d6'],
  tops = 2,
  size = 78,
  spinTime = 9,
  onClash,
  className,
  style,
  ...schedule
}: KomaTopSpinProps) {
  const enabled = useEnabled(schedule)
  const R = size / 2
  const s = useRef({
    tops: [] as Top[],
    held: false,
    who: 0,
    px: 0, py: 0, // end of the string
    best: 0, // longest pull so far
    loose: 0, // the freed string, fading
    w: 0,
    sparks: [] as { x: number; y: number; vx: number; vy: number; life: number }[],
  }).current

  const find = (x: number, y: number) =>
    s.tops.findIndex((o) => abs(x - o.x - sin(o.lean) * o.side * R * 0.8) < R + 6 && y > TOP - o.y - size * 1.12 - 6 && y < TOP - o.y + 8)
  const hit = (x: number, y: number) => find(x, y) >= 0
  const grab = (x: number, y: number) => {
    const i = find(x, y)
    if (i < 0) return false
    s.held = true
    s.who = i
    s.best = 0
    s.px = x
    s.py = y
    return true
  }

  const draw = ({ ctx, canvas, w, h, dt, t, pointer, reduced }: Frame) => {
    if (w < 180) return false // hidden or not laid out: keep everything as it is
    const lo = SIDE + R * 0.6
    const hi = w - SIDE - R * 0.6
    const n = clamp(Math.round(tops), 1, 4)
    if (s.w !== w) s.tops = []
    s.w = w
    if (s.tops.length > n) s.tops.length = n
    while (s.tops.length < n) {
      const i = s.tops.length
      s.tops.push({ x: SIDE + ((w - SIDE * 2) * (i + 0.5)) / n, vx: 0, y: 0, vy: 0, spin: 0, turn: i, lean: 0.72, side: i % 2 ? -1 : 1, phase: 0, roll: 0 })
    }
    if (s.who >= n) {
      // the top the string belonged to is gone, so drop the string with it
      s.held = false
      s.loose = 0
      s.who = 0
    }

    const o = s.tops[s.who]
    if (s.held) {
      // the string unwinds from the waist as the hand moves away
      const ox = s.px
      const oy = s.py
      s.px = clamp(pointer.x, 10, w - 10)
      s.py = clamp(pointer.y, 10, h - 6)
      const len = hypot(s.px - o.x, s.py - TOP + R * 0.7)
      const speed = dt ? hypot(s.px - ox, s.py - oy) / dt : 0
      if (len > s.best) {
        const d = min(len - s.best, 40)
        s.best = len
        o.spin = min(1, o.spin + d * 0.004 + d * speed * 0.000012)
        o.turn += d * 0.12
      }
      if (reduced) o.spin = 1
      if (!pointer.down || s.best > min(230, w * 0.55)) {
        s.held = false
        if (s.best > R + 14 || o.spin > 0.2) {
          o.spin = max(o.spin, 0.45)
          o.vx = clamp((o.x - s.px) * 2.4, -330, 330) || 120
          o.vy = 190
          s.loose = 1
        } else {
          // only a tap: give it a flick
          o.spin = min(1, o.spin + 0.45)
          o.vx += (o.x < w / 2 ? 1 : -1) * rand(90, 190)
          o.vy = 170
        }
      }
    }

    let busy = s.held || s.loose > 0 || !!s.sparks.length
    s.loose = max(0, s.loose - (reduced ? 1 : dt * 2.6))
    for (const k of s.tops) {
      if (reduced) {
        k.lean = s.held && k === o ? 0 : 0.72
        k.spin = k.y = 0
        continue
      }
      k.spin = max(0, k.spin - dt / max(1, spinTime))
      const up = k.spin > 0.08
      k.turn += k.spin * dt * 46
      // the edge dips a little, so they keep meeting in the middle
      k.phase += dt * (3 + k.spin * 9)
      // upright while fast, wide wobbles when slow, then over it goes
      // falling over, it leans away from the nearest other top
      if (up) {
        const near = s.tops.filter((q) => q !== k).sort((a, b) => abs(a.x - k.x) - abs(b.x - k.x))[0]
        if (near) k.side = k.x < near.x ? -1 : 1
      }
      const want = up ? (1 - min(1, k.spin * 2.4)) ** 2 * 0.62 : 0.72
      k.lean += (want - k.lean) * min(1, dt * (up ? 9 : 5))
      k.vx += up ? sin(k.phase * 0.7) * 130 * (1.2 - k.spin) * dt + (w / 2 - k.x) * 1.7 * dt : -k.vx * 3.4 * dt
      k.vx *= exp(-dt * 0.22)
      k.x += k.vx * dt
      k.roll += (up ? 0 : k.vx / R) * dt
      if (k.x < lo || k.x > hi) {
        k.x = clamp(k.x, lo, hi)
        if (abs(k.vx) > 60 && up) burst(k.x + sign(k.vx) * R * 0.4, TOP - 4, 5)
        k.vx *= -0.86
      }
      k.vy -= 1300 * dt
      k.y += k.vy * dt
      if (k.y < 0) {
        k.y = 0
        k.vy = k.vy < -120 ? k.vy * -0.35 : 0
      }
      if (k.spin > 0 || k.y > 0 || abs(k.vx) > 1.5 || abs(k.lean - want) > 0.004) busy = true
    }
    // clashes
    for (let i = 0; i < n && !reduced; i++) {
      for (let j = i + 1; j < n; j++) {
        const a = s.tops[i]
        const b = s.tops[j]
        const gap = size * 0.98
        const d = b.x - a.x || 0.1
        if (abs(d) >= gap || abs(a.y - b.y) > R) continue
        const push = ((gap - abs(d)) / 2) * sign(d)
        a.x = clamp(a.x - push, lo, hi)
        b.x = clamp(b.x + push, lo, hi)
        const v = (a.vx - b.vx) * sign(d)
        const power = a.spin + b.spin
        if (v <= 0) continue
        const kick = v * 0.92 + power * 110
        a.vx -= (sign(d) * kick) / 1.7
        b.vx += (sign(d) * kick) / 1.7
        if (power < 0.1) continue
        // the slower one steals some spin and hops
        const m = (a.spin - b.spin) * 0.22
        a.spin = clamp(a.spin - m - 0.02, 0, 1)
        b.spin = clamp(b.spin + m - 0.02, 0, 1)
        a.vy = b.vy = 90 + power * 70
        burst((a.x + b.x) / 2, TOP - size * 0.5, 9 + power * 12)
        onClash?.()
      }
    }

    const hot = s.held || (pointer.inside && hit(pointer.x, pointer.y))
    canvas.style.pointerEvents = hot ? 'auto' : 'none'
    canvas.style.cursor = s.held ? 'grabbing' : 'grab'
    ctx.clearRect(0, 0, w, h)
    ctx.lineCap = ctx.lineJoin = 'round'
    s.tops.forEach((k, i) => top(ctx, k, i, t))
    if (s.held || s.loose) {
      const ax = o.x
      const ay = TOP - o.y - R * 0.55
      ctx.globalAlpha = s.held ? 1 : s.loose
      const sag = s.held ? 0 : (1 - s.loose) * 60
      const from = s.held ? 0 : 1 - s.loose * 0.8
      for (const [lw, c] of [[4, '#7d5a2e'], [2.4, '#f3e2bd']] as const) {
        ctx.lineWidth = lw
        ctx.strokeStyle = c
        ctx.beginPath()
        ctx.moveTo(ax + (s.px - ax) * from, ay + (s.py - ay) * from + sag)
        ctx.quadraticCurveTo((ax + s.px) / 2 + sin(t * 30) * 3, (ay + s.py) / 2 + sag * 1.3 + (s.held ? sin(t * 40) * 2 : 0), s.px, s.py + sag)
        ctx.stroke()
      }
      ctx.fillStyle = colors[0] ?? '#e23b3b'
      ctx.beginPath()
      ctx.arc(s.px, s.py + sag, 6.5, 0, TAU)
      ctx.fill()
      ctx.globalAlpha = 1
    }
    ctx.globalCompositeOperation = 'lighter'
    for (const p of s.sparks) {
      p.life -= dt
      p.vy += 700 * dt
      p.x += p.vx * dt
      p.y += p.vy * dt
      ctx.globalAlpha = clamp(p.life * 3, 0, 1)
      ctx.strokeStyle = p.life > 0.3 ? '#fff2b0' : '#ff9a2e'
      ctx.lineWidth = 2.2
      ctx.beginPath()
      ctx.moveTo(p.x, p.y)
      ctx.lineTo(p.x - p.vx * 0.035, p.y - p.vy * 0.035)
      ctx.stroke()
    }
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = 'source-over'
    s.sparks = reduced ? [] : s.sparks.filter((p) => p.life > 0)
    return !reduced && busy
  }

  const burst = (x: number, y: number, n: number) => {
    for (let i = 0; i < n && s.sparks.length < 90; i++) {
      const a = rand(-PI, 0)
      const v = rand(80, 420)
      s.sparks.push({ x, y, vx: cos(a) * v, vy: sin(a) * v, life: rand(0.25, 0.65) })
    }
  }

  const top = (ctx: CanvasRenderingContext2D, k: Top, i: number, t: number) => {
    const list = i % 2 ? rivalColors : colors
    const fast = clamp(k.spin * 3, 0, 1)
    ctx.fillStyle = `rgba(0,0,0,${0.35 / (1 + k.y * 0.03)})`
    ctx.beginPath()
    ctx.ellipse(k.x + sin(k.lean) * k.side * R * 0.6, TOP, R * 0.8, 3.5, 0, 0, TAU)
    ctx.fill()
    ctx.save()
    ctx.translate(k.x, TOP - k.y)
    // lying down it rests on its rim; upright it circles on its point
    const wob = k.spin > 0.08 ? sin(k.phase) * k.lean + sin(t * 50) * 0.008 * fast : k.side * k.lean
    ctx.rotate(wob)
    ctx.scale(R, R)
    const wood = (x0: number, x1: number, base: string) => {
      ctx.fillStyle = base
      ctx.fill()
      const g = ctx.createLinearGradient(x0, 0, x1, 0)
      g.addColorStop(0, 'rgba(30,10,0,.6)')
      g.addColorStop(0.35, 'rgba(255,255,255,.4)')
      g.addColorStop(0.6, 'rgba(255,255,255,0)')
      g.addColorStop(1, 'rgba(30,10,0,.65)')
      ctx.fillStyle = g
      ctx.fill()
    }
    // iron point, cone, waist with string, disc
    ctx.beginPath()
    ctx.moveTo(-0.06, -0.24)
    ctx.lineTo(0, 0)
    ctx.lineTo(0.06, -0.24)
    wood(-0.07, 0.07, '#aab2bf')
    ctx.beginPath()
    ctx.moveTo(-0.09, -0.2)
    ctx.lineTo(0.09, -0.2)
    ctx.bezierCurveTo(0.3, -0.5, 0.75, -0.62, 0.96, -0.86)
    ctx.lineTo(-0.96, -0.86)
    ctx.bezierCurveTo(-0.75, -0.62, -0.3, -0.5, -0.09, -0.2)
    wood(-0.9, 0.9, '#d9a15c')
    if (!(s.held && s.who === i) && k.spin < 0.02) {
      ctx.strokeStyle = '#f3e2bd'
      ctx.lineWidth = 0.05
      for (let j = 0; j < 4; j++) {
        const x = 0.15 + j * 0.11
        ctx.beginPath()
        ctx.ellipse(0, -0.3 - j * 0.075, x, 0.05, 0, 0.1, PI - 0.1)
        ctx.stroke()
      }
    }
    ctx.beginPath()
    ctx.moveTo(-1, -1)
    ctx.lineTo(-1, -0.86)
    ctx.ellipse(0, -0.86, 1, 0.3, 0, PI, 0, true)
    ctx.lineTo(1, -1)
    ctx.ellipse(0, -1, 1, 0.3, 0, 0, PI)
    wood(-1, 1, list[0] ?? '#e23b3b')
    // painted face, seen from a little above
    const rings = list.slice(0, 8)
    rings.forEach((c, j) => {
      const r = 1 - j / rings.length
      ctx.beginPath()
      ctx.ellipse(0, -1, r, r * 0.3, 0, 0, TAU)
      ctx.fillStyle = c
      ctx.fill()
      ctx.strokeStyle = 'rgba(30,10,0,.28)'
      ctx.lineWidth = 0.016
      ctx.stroke()
    })
    ctx.save()
    ctx.translate(0, -1)
    ctx.scale(1, 0.3)
    // brush marks: clear when slow, a blur of light when fast
    ctx.lineWidth = 0.12
    ctx.strokeStyle = `rgba(255,255,255,${0.7 - fast * 0.5})`
    for (let j = 0; j < 3; j++) {
      const a = k.turn + k.roll + (j * TAU) / 3
      ctx.beginPath()
      ctx.arc(0, 0, 0.72, a, a + 0.35 + fast * 0.9)
      ctx.stroke()
    }
    const g = ctx.createLinearGradient(-1, -1, 1, 1)
    g.addColorStop(0.2, 'rgba(255,255,255,0)')
    g.addColorStop(0.45, 'rgba(255,255,255,.35)')
    g.addColorStop(0.6, 'rgba(255,255,255,0)')
    g.addColorStop(1, 'rgba(30,0,20,.35)')
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.arc(0, 0, 1, 0, TAU)
    ctx.fill()
    ctx.restore()
    // stem
    ctx.beginPath()
    ctx.moveTo(-0.1, -1)
    ctx.lineTo(-0.065, -1.42)
    ctx.quadraticCurveTo(0, -1.5, 0.065, -1.42)
    ctx.lineTo(0.1, -1)
    ctx.quadraticCurveTo(0, -0.96, -0.1, -1)
    wood(-0.1, 0.1, '#d9a15c')
    ctx.restore()
  }

  const { ref, wake } = useAnticCanvas(draw, enabled)

  // a press only belongs to the toy when it lands on it; everything else passes through
  const press = useRef(grab)
  press.current = grab
  useEffect(() => {
    const c = ref.current
    if (!c || !enabled) return
    const start = (e: MouseEvent | TouchEvent) => {
      const p = 'changedTouches' in e ? e.changedTouches[0] : e
      const r = c.getBoundingClientRect()
      if (('button' in e && e.button) || !press.current(p.clientX - r.left, p.clientY - r.top)) return
      e.preventDefault()
      wake()
    }
    window.addEventListener('mousedown', start)
    window.addEventListener('touchstart', start, { passive: false })
    return () => {
      window.removeEventListener('mousedown', start)
      window.removeEventListener('touchstart', start)
      c.style.pointerEvents = 'none'
    }
  }, [enabled])

  return (
    <AnticHost canvasRef={ref} bleed={[TOP, SIDE, BELOW, SIDE]} className={className} style={style}>
      {children}
    </AnticHost>
  )
}
