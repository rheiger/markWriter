"""Read the real X11 pointer path down from the screen root to an editor client."""

from ctypes import CDLL, POINTER, byref, c_char_p, c_int, c_uint, c_ulong, c_void_p
import json
import sys

x11 = CDLL('libX11.so.6')
x11.XOpenDisplay.argtypes = [c_char_p]
x11.XOpenDisplay.restype = c_void_p
x11.XCloseDisplay.argtypes = [c_void_p]
x11.XDefaultRootWindow.argtypes = [c_void_p]
x11.XDefaultRootWindow.restype = c_ulong
x11.XQueryPointer.argtypes = [
    c_void_p, c_ulong, POINTER(c_ulong), POINTER(c_ulong),
    POINTER(c_int), POINTER(c_int), POINTER(c_int), POINTER(c_int), POINTER(c_uint),
]
x11.XQueryPointer.restype = c_int


def read_pointer(display, editor):
    window = x11.XDefaultRootWindow(display)
    trail = []
    root, child = c_ulong(), c_ulong()
    root_x, root_y, x, y = c_int(), c_int(), c_int(), c_int()
    mask = c_uint()
    while window and window not in trail and len(trail) < 64:
        trail.append(window)
        if not x11.XQueryPointer(display, window, byref(root), byref(child), byref(root_x), byref(root_y),
                                   byref(x), byref(y), byref(mask)):
            break
        if window == editor:
            return dict(client=window, x=x.value, y=y.value, rootX=root_x.value, rootY=root_y.value, ancestors=trail)
        window = child.value
    return dict(client=None, rootX=root_x.value, rootY=root_y.value, ancestors=trail)


client = int(sys.argv[1])
display = x11.XOpenDisplay(None)
if not display:
    raise SystemExit('Cannot open the isolated X11 display')
try:
    print(json.dumps(read_pointer(display, client)))
finally:
    x11.XCloseDisplay(display)
