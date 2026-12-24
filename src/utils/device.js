/*
 * Doom's Enhancement Suite for SillyTavern — which kind of device this is
 * Copyright (C) 2026 Jordan (DangerDaza)
 *
 * This file is part of Doom's Enhancement Suite and is licensed under the
 * GNU Affero General Public License v3.0 or later. If you redistribute this
 * file or a modified version of it, you must keep this notice intact, state
 * your changes, and release your version under the same license.
 *
 * See the LICENSE file in the project root for the full terms and for
 * additional copyright notices.
 *
 * https://github.com/DangerDaza/Dooms-Enhancement-Suite
 */

/**
 * Whether this is a phone or a tablet: a device whose main way of pointing
 * is a finger. A computer is not one, even with a touch screen or in a
 * narrow window, because its main pointer is a mouse or a trackpad.
 *
 * DES's settings are shared between a person's devices, so anything meant
 * for a phone alone (the swipes, the side panels, hiding the Doom button)
 * asks this before it acts, and a choice made on the phone can never lock a
 * computer out (Dazia, 24 Dec 2026: "all of the swiping and panels … is
 * supposed to be mobile only I am locked on desktop because I have no D
 * button").
 */
export const TOUCH_DEVICE = '(pointer: coarse)';

export function isTouchDevice(win = globalThis.window) {
    try { return !!(win && win.matchMedia && win.matchMedia(TOUCH_DEVICE).matches); } catch (e) { return false; }
}
