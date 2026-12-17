#!/usr/bin/env python3
"""
Genera src/styles/modoOscuroAuto.css a partir del código del frontend.

Recorre todos los .jsx/.js y .css de src/ y, para el modo oscuro, reasigna:
  1) clases Tailwind de colores claros (bg-*, from-/to-/via-*, border-*, ring-*,
     divide-*) y de textos oscuros (text-*), incluidas hover: y /opacidad;
  2) colores en estilos en línea (style={{ background: "#fff", color: ... }}),
     que React escribe como rgb(...);
  3) atributos fill/stroke de SVG (gráficos);
  4) reglas de los .css de cada módulo (RedesAgencia.css, tareas.css, ...).

Uso (desde la carpeta frontend):   python scripts/generarModoOscuro.py
Volver a ejecutarlo cuando se agregue un módulo nuevo o colores nuevos.
"""
import re, os, math, colorsys, glob
SRC = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'src')
SALIDA = os.path.join(SRC, 'styles', 'modoOscuroAuto.css')
# Paleta Tailwind (r, g, b)
PAL = {
    ('amber', '100'): (254, 243, 198),
    ('amber', '200'): (254, 230, 133),
    ('amber', '300'): (255, 210, 48),
    ('amber', '400'): (255, 185, 0),
    ('amber', '50'): (255, 251, 235),
    ('amber', '500'): (254, 154, 0),
    ('amber', '600'): (225, 113, 0),
    ('amber', '700'): (187, 77, 0),
    ('amber', '800'): (151, 60, 0),
    ('amber', '900'): (123, 51, 6),
    ('amber', '950'): (70, 25, 1),
    ('black', ''): (0, 0, 0),
    ('blue', '100'): (219, 234, 254),
    ('blue', '200'): (190, 219, 255),
    ('blue', '300'): (142, 197, 255),
    ('blue', '400'): (81, 162, 255),
    ('blue', '50'): (239, 246, 255),
    ('blue', '500'): (43, 127, 255),
    ('blue', '600'): (21, 93, 252),
    ('blue', '700'): (20, 71, 230),
    ('blue', '800'): (25, 60, 184),
    ('blue', '900'): (28, 57, 142),
    ('blue', '950'): (22, 36, 86),
    ('cyan', '100'): (206, 250, 254),
    ('cyan', '200'): (162, 244, 253),
    ('cyan', '300'): (83, 234, 253),
    ('cyan', '400'): (0, 211, 242),
    ('cyan', '50'): (236, 254, 255),
    ('cyan', '500'): (0, 184, 219),
    ('cyan', '600'): (0, 146, 184),
    ('cyan', '700'): (0, 117, 149),
    ('cyan', '800'): (0, 95, 120),
    ('cyan', '900'): (16, 78, 100),
    ('cyan', '950'): (5, 51, 69),
    ('emerald', '100'): (208, 250, 229),
    ('emerald', '200'): (164, 244, 207),
    ('emerald', '300'): (94, 233, 181),
    ('emerald', '400'): (0, 212, 146),
    ('emerald', '50'): (236, 253, 245),
    ('emerald', '500'): (0, 188, 125),
    ('emerald', '600'): (0, 153, 102),
    ('emerald', '700'): (0, 122, 85),
    ('emerald', '800'): (0, 96, 69),
    ('emerald', '900'): (0, 79, 59),
    ('emerald', '950'): (0, 44, 34),
    ('fuchsia', '100'): (250, 232, 255),
    ('fuchsia', '200'): (246, 207, 255),
    ('fuchsia', '300'): (244, 168, 255),
    ('fuchsia', '400'): (237, 106, 255),
    ('fuchsia', '50'): (253, 244, 255),
    ('fuchsia', '500'): (225, 42, 251),
    ('fuchsia', '600'): (200, 0, 222),
    ('fuchsia', '700'): (168, 0, 183),
    ('fuchsia', '800'): (138, 1, 148),
    ('fuchsia', '900'): (114, 19, 120),
    ('fuchsia', '950'): (75, 0, 79),
    ('gray', '100'): (243, 244, 246),
    ('gray', '200'): (229, 231, 235),
    ('gray', '300'): (209, 213, 220),
    ('gray', '400'): (153, 161, 175),
    ('gray', '50'): (249, 250, 251),
    ('gray', '500'): (106, 114, 130),
    ('gray', '600'): (74, 85, 101),
    ('gray', '700'): (54, 65, 83),
    ('gray', '800'): (30, 41, 57),
    ('gray', '900'): (16, 24, 40),
    ('gray', '950'): (3, 7, 18),
    ('green', '100'): (220, 252, 231),
    ('green', '200'): (185, 248, 207),
    ('green', '300'): (123, 241, 168),
    ('green', '400'): (5, 223, 114),
    ('green', '50'): (240, 253, 244),
    ('green', '500'): (0, 201, 80),
    ('green', '600'): (0, 166, 62),
    ('green', '700'): (0, 130, 54),
    ('green', '800'): (1, 102, 48),
    ('green', '900'): (13, 84, 43),
    ('green', '950'): (3, 46, 21),
    ('indigo', '100'): (224, 231, 255),
    ('indigo', '200'): (198, 210, 255),
    ('indigo', '300'): (163, 179, 255),
    ('indigo', '400'): (124, 134, 255),
    ('indigo', '50'): (238, 242, 255),
    ('indigo', '500'): (97, 95, 255),
    ('indigo', '600'): (79, 57, 246),
    ('indigo', '700'): (67, 45, 215),
    ('indigo', '800'): (55, 42, 172),
    ('indigo', '900'): (49, 44, 133),
    ('indigo', '950'): (30, 26, 77),
    ('lime', '100'): (236, 252, 202),
    ('lime', '200'): (216, 249, 153),
    ('lime', '300'): (187, 244, 81),
    ('lime', '400'): (154, 230, 0),
    ('lime', '50'): (247, 254, 231),
    ('lime', '500'): (124, 207, 0),
    ('lime', '600'): (94, 165, 0),
    ('lime', '700'): (73, 125, 0),
    ('lime', '800'): (60, 99, 0),
    ('lime', '900'): (53, 83, 14),
    ('lime', '950'): (25, 46, 3),
    ('mauve', '100'): (243, 241, 243),
    ('mauve', '200'): (231, 228, 231),
    ('mauve', '300'): (215, 208, 215),
    ('mauve', '400'): (168, 158, 169),
    ('mauve', '500'): (121, 105, 123),
    ('mauve', '600'): (89, 76, 91),
    ('mauve', '700'): (70, 57, 71),
    ('mauve', '800'): (42, 33, 44),
    ('mauve', '900'): (29, 22, 30),
    ('mauve', '950'): (12, 9, 12),
    ('mist', '100'): (241, 243, 243),
    ('mist', '200'): (227, 231, 232),
    ('mist', '300'): (208, 214, 216),
    ('mist', '400'): (156, 168, 171),
    ('mist', '50'): (249, 251, 251),
    ('mist', '500'): (103, 120, 124),
    ('mist', '600'): (75, 88, 91),
    ('mist', '700'): (57, 68, 71),
    ('mist', '800'): (34, 41, 43),
    ('mist', '900'): (22, 27, 29),
    ('mist', '950'): (9, 11, 12),
    ('olive', '100'): (244, 244, 240),
    ('olive', '200'): (232, 232, 227),
    ('olive', '300'): (216, 216, 208),
    ('olive', '400'): (171, 171, 156),
    ('olive', '50'): (251, 251, 249),
    ('olive', '500'): (124, 124, 103),
    ('olive', '600'): (91, 91, 75),
    ('olive', '700'): (71, 71, 57),
    ('olive', '800'): (43, 43, 34),
    ('olive', '900'): (29, 29, 22),
    ('olive', '950'): (12, 12, 9),
    ('orange', '100'): (255, 237, 212),
    ('orange', '200'): (255, 214, 167),
    ('orange', '300'): (255, 184, 106),
    ('orange', '400'): (255, 137, 4),
    ('orange', '50'): (255, 247, 237),
    ('orange', '500'): (255, 105, 0),
    ('orange', '600'): (245, 73, 0),
    ('orange', '700'): (202, 53, 0),
    ('orange', '800'): (159, 45, 0),
    ('orange', '900'): (126, 42, 12),
    ('orange', '950'): (68, 19, 6),
    ('pink', '100'): (252, 231, 243),
    ('pink', '200'): (252, 206, 232),
    ('pink', '300'): (253, 165, 213),
    ('pink', '400'): (251, 100, 182),
    ('pink', '50'): (253, 242, 248),
    ('pink', '500'): (246, 51, 154),
    ('pink', '600'): (230, 0, 118),
    ('pink', '700'): (198, 0, 92),
    ('pink', '800'): (163, 0, 76),
    ('pink', '900'): (134, 16, 67),
    ('pink', '950'): (81, 4, 36),
    ('purple', '100'): (243, 232, 255),
    ('purple', '200'): (233, 212, 255),
    ('purple', '300'): (218, 178, 255),
    ('purple', '400'): (194, 122, 255),
    ('purple', '50'): (250, 245, 255),
    ('purple', '500'): (173, 70, 255),
    ('purple', '600'): (152, 16, 250),
    ('purple', '700'): (130, 0, 219),
    ('purple', '800'): (110, 17, 176),
    ('purple', '900'): (89, 22, 139),
    ('purple', '950'): (60, 3, 102),
    ('red', '100'): (255, 226, 226),
    ('red', '200'): (255, 201, 201),
    ('red', '300'): (255, 162, 162),
    ('red', '400'): (255, 100, 103),
    ('red', '50'): (254, 242, 242),
    ('red', '500'): (251, 44, 54),
    ('red', '600'): (231, 0, 11),
    ('red', '700'): (193, 0, 7),
    ('red', '800'): (159, 7, 18),
    ('red', '900'): (130, 24, 26),
    ('red', '950'): (70, 8, 9),
    ('rose', '100'): (255, 228, 230),
    ('rose', '200'): (255, 204, 211),
    ('rose', '300'): (255, 161, 173),
    ('rose', '400'): (255, 99, 126),
    ('rose', '50'): (255, 241, 242),
    ('rose', '500'): (255, 32, 86),
    ('rose', '600'): (236, 0, 63),
    ('rose', '700'): (199, 0, 54),
    ('rose', '800'): (165, 0, 54),
    ('rose', '900'): (139, 8, 54),
    ('rose', '950'): (77, 2, 24),
    ('sky', '100'): (223, 242, 254),
    ('sky', '200'): (184, 230, 254),
    ('sky', '300'): (116, 212, 255),
    ('sky', '400'): (0, 188, 255),
    ('sky', '50'): (240, 249, 255),
    ('sky', '500'): (0, 166, 244),
    ('sky', '600'): (0, 132, 209),
    ('sky', '700'): (0, 105, 168),
    ('sky', '800'): (0, 89, 138),
    ('sky', '900'): (2, 74, 112),
    ('sky', '950'): (5, 47, 74),
    ('slate', '100'): (241, 245, 249),
    ('slate', '200'): (226, 232, 240),
    ('slate', '300'): (202, 213, 226),
    ('slate', '400'): (144, 161, 185),
    ('slate', '50'): (248, 250, 252),
    ('slate', '500'): (98, 116, 142),
    ('slate', '600'): (69, 85, 108),
    ('slate', '700'): (49, 65, 88),
    ('slate', '800'): (29, 41, 61),
    ('slate', '900'): (15, 23, 43),
    ('slate', '950'): (2, 6, 24),
    ('stone', '100'): (245, 245, 244),
    ('stone', '200'): (231, 229, 228),
    ('stone', '300'): (214, 211, 209),
    ('stone', '400'): (166, 160, 155),
    ('stone', '50'): (250, 250, 249),
    ('stone', '500'): (121, 113, 107),
    ('stone', '600'): (87, 83, 77),
    ('stone', '700'): (68, 64, 59),
    ('stone', '800'): (41, 37, 36),
    ('stone', '900'): (28, 25, 23),
    ('stone', '950'): (12, 10, 9),
    ('taupe', '100'): (243, 241, 241),
    ('taupe', '200'): (232, 228, 227),
    ('taupe', '300'): (216, 210, 208),
    ('taupe', '400'): (171, 160, 156),
    ('taupe', '50'): (251, 250, 249),
    ('taupe', '500'): (124, 109, 103),
    ('taupe', '600'): (91, 79, 75),
    ('taupe', '700'): (71, 60, 57),
    ('taupe', '800'): (43, 36, 34),
    ('taupe', '900'): (29, 24, 22),
    ('taupe', '950'): (12, 10, 9),
    ('teal', '100'): (203, 251, 241),
    ('teal', '200'): (150, 247, 228),
    ('teal', '300'): (70, 236, 213),
    ('teal', '400'): (0, 213, 190),
    ('teal', '50'): (240, 253, 250),
    ('teal', '500'): (0, 187, 167),
    ('teal', '600'): (0, 150, 137),
    ('teal', '700'): (0, 120, 111),
    ('teal', '800'): (0, 95, 90),
    ('teal', '900'): (11, 79, 74),
    ('teal', '950'): (2, 47, 46),
    ('violet', '100'): (237, 233, 254),
    ('violet', '200'): (221, 214, 255),
    ('violet', '300'): (196, 180, 255),
    ('violet', '400'): (166, 132, 255),
    ('violet', '50'): (245, 243, 255),
    ('violet', '500'): (142, 81, 255),
    ('violet', '600'): (127, 34, 254),
    ('violet', '700'): (112, 8, 231),
    ('violet', '800'): (93, 14, 192),
    ('violet', '900'): (77, 23, 154),
    ('violet', '950'): (47, 13, 104),
    ('white', ''): (255, 255, 255),
    ('yellow', '100'): (254, 249, 194),
    ('yellow', '200'): (255, 240, 133),
    ('yellow', '300'): (255, 223, 32),
    ('yellow', '400'): (253, 199, 0),
    ('yellow', '50'): (254, 252, 232),
    ('yellow', '500'): (240, 177, 0),
    ('yellow', '600'): (208, 135, 0),
    ('yellow', '700'): (166, 95, 0),
    ('yellow', '800'): (137, 75, 0),
    ('yellow', '900'): (115, 62, 10),
    ('yellow', '950'): (67, 32, 4),
    ('zinc', '100'): (244, 244, 245),
    ('zinc', '200'): (228, 228, 231),
    ('zinc', '300'): (212, 212, 216),
    ('zinc', '400'): (159, 159, 169),
    ('zinc', '500'): (113, 113, 123),
    ('zinc', '600'): (82, 82, 92),
    ('zinc', '700'): (63, 63, 70),
    ('zinc', '800'): (39, 39, 42),
    ('zinc', '900'): (24, 24, 27),
    ('zinc', '950'): (9, 9, 11),
}
PAL[('white','')]=(255,255,255); PAL[('black','')]=(0,0,0)
NEUTRAL={'slate','gray','zinc','neutral','stone'}
# ---------- color mapping ----------
def hx(rgb): return '#%02x%02x%02x'%tuple(int(round(max(0,min(255,v)))) for v in rgb)
def hls(rgb):
    h,l,s=colorsys.rgb_to_hls(*[v/255 for v in rgb]); return h,l,s
def from_hls(h,l,s): return tuple(v*255 for v in colorsys.hls_to_rgb(h,l,s))
def es_claro(rgb): return hls(rgb)[1]>=0.75
def es_neutro(rgb): return max(rgb)-min(rgb) <= 14
def bg_map(rgb):
    h,l,s=hls(rgb)
    if es_neutro(rgb) or l>=0.995:
        return '#111a2e' if l>=0.985 else '#142036' if l>=0.96 else '#1a2640' if l>=0.92 else '#22304d'
    return hx(from_hls(h, 0.13+(1-l)*0.28, min(s,0.7)*0.55))
def text_map(rgb):
    h,l,s=hls(rgb)
    if es_neutro(rgb) or s<0.2: return hx(from_hls(h, min(0.92, 0.93-l*0.75), s*0.5))
    return hx(from_hls(h, max(0.7, 0.9-l*0.5), min(1,s)))
def border_map(rgb):
    h,l,s=hls(rgb)
    if es_neutro(rgb): return '#24324f' if l>=0.88 else '#2e3e60'
    return hx(from_hls(h, 0.27, s*0.5))
def parse_color(c):
    c=c.strip().lower()
    if c=='white': return (255,255,255),1
    m=re.fullmatch(r'#([0-9a-f]{3,8})',c)
    if m:
        v=m.group(1)
        if len(v) in (3,4): v=''.join(ch*2 for ch in v)
        rgb=tuple(int(v[i:i+2],16) for i in (0,2,4)); a=int(v[6:8],16)/255 if len(v)==8 else 1
        return rgb,a
    m=re.fullmatch(r'rgba?\(\s*(\d+)[ ,]+(\d+)[ ,]+(\d+)\s*(?:[,/]\s*([\d.]+%?))?\s*\)',c)
    if m:
        a=m.group(4); a=1 if a is None else (float(a[:-1])/100 if a.endswith('%') else float(a))
        return (int(m.group(1)),int(m.group(2)),int(m.group(3))),a
    return None,None
def with_alpha(h,a):
    if a>=1: return h
    r,g,b=(int(h[i:i+2],16) for i in (1,3,5)); return f'rgba({r},{g},{b},{a:g})'
N='html.modo-oscuro'
files=[f for f in glob.glob(os.path.join(SRC,'**','*'),recursive=True) if f.endswith(('.jsx','.js')) and os.sep+'layouts'+os.sep not in f and '.test.' not in f]
code='\n'.join(open(f,encoding='utf-8',errors='ignore').read() for f in files)
out=[]
# ---------- 1) tailwind classes ----------
tokens=set(re.findall(r'(?<![\w\-:/\[])((?:hover:|focus:|group-hover:)?(?:bg|text|border|border-[trblxy]|from|to|via|ring|divide)-(?:[a-z]+-\d{2,3}|white|black|\[#[0-9a-fA-F]{3,8}\])(?:/\d{1,3})?)(?![\w\-\[])', code))
def esc(c): return re.sub(r'([:/\[\]#.])', r'\\\1', c)
X=':not(aside *)'
reglas={}
def add(sel, decl): reglas.setdefault(decl,[]).append(sel)
for t in sorted(tokens):
    var, _, base = t.rpartition(':') if ':' in t else ('', '', t)
    m=re.fullmatch(r'(bg|text|border|border-[trblxy]|from|to|via|ring|divide)-(?:([a-z]+)-(\d{2,3})|(white|black)|\[(#[0-9a-fA-F]{3,8})\])(?:/(\d{1,3}))?', base)
    if not m: continue
    prop, name, shade, wb, arb, op = m.groups()
    if arb: rgb,_a=parse_color(arb)
    elif wb: rgb=PAL[(wb,'')]; name=wb
    else:
        if (name,shade) not in PAL: continue
        rgb=PAL[(name,shade)]
    alpha=int(op)/100 if op else 1
    pseudo=':hover' if var=='hover' else ':focus' if var=='focus' else ''
    if var=='group-hover': continue
    sel=f'{N} .{esc(t)}{pseudo}{X}'
    if prop=='bg' and es_claro(rgb):
        add(sel, f'background-color: {with_alpha(bg_map(rgb),alpha)}')
    elif prop in ('from','to','via') and es_claro(rgb):
        c=bg_map(rgb); r_,g_,b_=(int(c[i:i+2],16) for i in (1,3,5)); sp=f'{r_} {g_} {b_}'
        if prop=='from': add(sel, f'--tw-gradient-from: rgb({sp}) var(--tw-gradient-from-position); --tw-gradient-to: rgb({sp} / 0) var(--tw-gradient-to-position); --tw-gradient-stops: var(--tw-gradient-from), var(--tw-gradient-to)')
        elif prop=='to': add(sel, f'--tw-gradient-to: rgb({sp}) var(--tw-gradient-to-position)')
        else: add(sel, f'--tw-gradient-to: rgb({sp} / 0) var(--tw-gradient-to-position); --tw-gradient-stops: var(--tw-gradient-from), rgb({sp}) var(--tw-gradient-via-position), var(--tw-gradient-to)')
    elif prop=='text' and hls(rgb)[1]<0.45:
        add(sel, f'color: {with_alpha(text_map(rgb),alpha)}')
    elif prop.startswith('border') and es_claro(rgb):
        add(sel, f'border-color: {with_alpha(border_map(rgb),alpha)}')
    elif prop=='divide' and es_claro(rgb):
        add(f'{N} .{esc(t)}{X} > :not([hidden]) ~ :not([hidden])', f'border-color: {border_map(rgb)}')
    elif prop=='ring' and es_claro(rgb):
        add(sel, f'--tw-ring-color: {border_map(rgb)}')
# ---------- 2) inline styles ----------
lits=set(re.findall(r'#[0-9a-fA-F]{8}\b|#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b|rgba?\([^)]*\)', code))
SC=[f'{N} main', f'{N} body > div:not(#root)']
def scoped(attrsels): return ', '.join(f'{N} :is(main, body > div:not(#root)) {a}' for a in attrsels)
vistos=set()
for lit in sorted(lits):
    rgb,a=parse_color(lit)
    if rgb is None: continue
    a=round(a,3)
    ser=f'rgb({rgb[0]}, {rgb[1]}, {rgb[2]})' if a>=1 else f'rgba({rgb[0]}, {rgb[1]}, {rgb[2]}, {a:g})'
    if ser in vistos: continue
    vistos.add(ser)
    h,l,s=hls(rgb)
    if l>=0.75 and a>=0.5:
        sels=[f'[style^="background: {ser}"]', f'[style*="; background: {ser}"]', f'[style^="background-color: {ser}"]', f'[style*="; background-color: {ser}"]']
        add(scoped(sels), f'background: {with_alpha(bg_map(rgb),a)} !important')
        add(scoped([f'[style*="solid {ser}"]', f'[style*="border-color: {ser}"]']), f'border-color: {with_alpha(border_map(rgb),a)} !important')
        if l>=0.9 and ser!='rgb(255, 255, 255)':
            add(scoped([f'[style*="gradient("][style*="deg, {ser}"]', f'[style*="gradient({ser}"]', f'[style*="to right, {ser}"]', f'[style*="to bottom, {ser}"]']), f'background: {bg_map(rgb)} !important')
    elif l<0.45 and a>=0.5:
        add(scoped([f'[style^="color: {ser}"]', f'[style*="; color: {ser}"]']), f'color: {text_map(rgb)} !important')
# white keyword
add(scoped(['[style^="background: white"]','[style*="; background: white"]','[style^="background-color: white"]','[style*="; background-color: white"]']), 'background: #111a2e !important')
# ---------- 3) SVG attrs (recharts) ----------
for attr in ('stroke','fill'):
    for hexc in set(re.findall(attr+r'=\{?["\'](#[0-9a-fA-F]{3,6})["\']', code)):
        rgb,_=parse_color(hexc); h,l,s=hls(rgb)
        if attr=='stroke' and l>=0.75: add(f'{N} main [stroke="{hexc}"]', f'stroke: {border_map(rgb)}')
        if attr=='fill' and l<0.45 and s<0.3: add(f'{N} main [fill="{hexc}"]', f'fill: {text_map(rgb)}')
        if attr=='fill' and l>=0.9: add(f'{N} main [fill="{hexc}"]', f'fill: {bg_map(rgb)}')
# ---------- 4) module CSS files ----------
cssfiles=sorted(f for f in glob.glob(os.path.join(SRC,'**','*.css'),recursive=True) if 'modoOscuro' not in f)
COLRE=re.compile(r'#[0-9a-fA-F]{8}\b|#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b|rgba?\([^)]*\)|\bwhite\b', re.I)
def map_value(prop, val):
    cambiado=[False]
    def rep(m):
        rgb,a=parse_color(m.group(0))
        if rgb is None: return m.group(0)
        l=hls(rgb)[1]
        if prop in ('background','background-color','background-image'):
            if l>=0.75: cambiado[0]=True; return with_alpha(bg_map(rgb),a)
        elif prop=='color':
            if l<0.45: cambiado[0]=True; return with_alpha(text_map(rgb),a)
        elif prop.startswith('border') or prop in ('outline','outline-color','box-shadow'):
            if l>=0.75 and prop!='box-shadow': cambiado[0]=True; return with_alpha(border_map(rgb),a)
        elif prop in ('fill',):
            if l<0.45: cambiado[0]=True; return text_map(rgb)
        elif prop=='stroke':
            if l>=0.75: cambiado[0]=True; return border_map(rgb)
        return m.group(0)
    nv=COLRE.sub(rep,val)
    return nv if cambiado[0] else None
def parse_blocks(txt):
    txt=re.sub(r'/\*.*?\*/','',txt,flags=re.S)
    i=0; res=[]
    def parse(seg, wrap=None):
        pos=0
        while True:
            j=seg.find('{',pos)
            if j<0: return
            sel=seg[pos:j].strip()
            depth=1;k=j+1
            while depth and k<len(seg):
                if seg[k]=='{': depth+=1
                elif seg[k]=='}': depth-=1
                k+=1
            body=seg[j+1:k-1]
            if sel.startswith('@media') or sel.startswith('@supports'): parse(body, sel)
            elif sel.startswith('@'): pass
            else: res.append((wrap,sel,body))
            pos=k
    parse(txt); return res
def var_map(nombre, v):
    """Variables CSS (--algo: color). El nombre indica para qué se usa."""
    n=nombre.lower()
    m=COLRE.fullmatch(v.strip())
    if not m: return None
    rgb,a=parse_color(m.group(0))
    if rgb is None: return None
    h,l,sat=hls(rgb)
    if re.search(r'(fg|text|txt|ink|texto|tinta|title|titulo|label|muted|sub)', n):
        return with_alpha(text_map(rgb),a) if l<0.45 else None
    if re.search(r'(line|border|borde|divider|separ|stroke|ring)', n):
        return with_alpha(border_map(rgb),a) if l>=0.75 else None
    if re.search(r'(bg|surface|card|fondo|panel|paper|sup|base|fill|track|tint|soft|claro|light)', n):
        return with_alpha(bg_map(rgb),a) if l>=0.75 else None
    if l<0.45 and sat>0.3:               # semánticos (ok, warn, bad, accent oscuros)
        return with_alpha(text_map(rgb),a)
    return None

def procesar_css(texto, rel):
    piezas=[]
    for wrap,sel,body in parse_blocks(texto):
        es_root = sel.strip() in (':root','html') or sel.strip().startswith(':root')
        if not es_root and re.search(r'(^|,)\s*(html|body)\b',sel): continue
        decls=[]
        for d in body.split(';'):
            if ':' not in d: continue
            p,v=d.split(':',1); p=p.strip(); v=v.strip()
            if p.startswith('--'):
                nv=var_map(p,v)
                if nv: decls.append(f'{p}: {nv}')
                continue
            if es_root: continue
            nv=map_value(p.lower(),v)
            if nv: decls.append(f'{p.lower()}: {nv}')
        if decls:
            if es_root: sels=N
            else: sels=', '.join(f'{N} {x.strip()}' for x in sel.split(',') if x.strip())
            r=f'{sels} {{ {"; ".join(decls)}; }}'
            piezas.append(f'{wrap} {{ {r} }}' if wrap else r)
    return f'/* ── {rel} ── */\n'+'\n'.join(piezas) if piezas else None

css_out=[]
for f in cssfiles:
    rel=os.path.relpath(f,SRC).replace(os.sep,'/')
    bloque=procesar_css(open(f,encoding='utf-8',errors='ignore').read(), rel)
    if bloque: css_out.append(bloque)
# CSS escrito dentro de los .jsx (<style>{`...`}</style> o constantes con CSS)
for f in sorted(files):
    if not f.endswith('.jsx'): continue
    txt=open(f,encoding='utf-8',errors='ignore').read()
    rel=os.path.relpath(f,SRC).replace(os.sep,'/')
    trozos=[]
    for lit in re.findall(r'`([^`]*)`', txt):
        if '{' not in lit or not re.search(r'[a-z-]+\s*:\s*[^;{}]+;', lit): continue
        lit=re.sub(r'\$\{[^}]*\}', '0', lit)
        if not re.search(r'[.#:\w\]]\s*\{', lit): continue
        trozos.append(lit)
    if trozos:
        bloque=procesar_css('\n'.join(trozos), rel+' (estilos en el componente)')
        if bloque: css_out.append(bloque)
# ---------- emit ----------
gen=['/* ═══ Generado automáticamente: colores claros de clases Tailwind, estilos en línea y CSS de módulos ═══ */']
for decl,sels in reglas.items():
    gen.append(',\n'.join(sorted(set(sels)))+f' {{ {decl}; }}')
gen += css_out
open(SALIDA,'w',encoding='utf-8',newline='\n').write('\n'.join(gen)+'\n')
print('Generado', SALIDA, '·', 'tokens',len(tokens),'lits',len(vistos),'reglas',len(reglas),'cssfiles',len(css_out))
