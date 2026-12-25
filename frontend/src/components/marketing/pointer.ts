/** Shared, mutable pointer position in -1..1. Written by window events, read by the 3D scene each frame,
    so the background reacts to the pointer even though its layer ignores clicks. */
export const pointer = { x: 0, y: 0 };
