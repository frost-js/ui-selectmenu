/** @import { SelectMenuItem, SelectMenuValue } from './select-menu.js'; */

import $ from '@fr0st/query';

/**
 * Copies public item data without exposing internal DOM nodes.
 * @param {SelectMenuItem} item The internal item.
 * @returns {SelectMenuItem|undefined} The copied item.
 */
export function cloneItem(item) {
    if (!item) {
        return;
    }

    const { element: _, children, ...data } = item;
    const copy = $._extend({}, data);

    if (children) {
        copy.children = children.map(cloneItem);
    }

    return copy;
}

/**
 * Gets all leaf items from a grouped result set.
 * @param {SelectMenuItem[]} items The items and groups.
 * @returns {SelectMenuItem[]} The leaf items.
 */
export function flattenItems(items) {
    return items.flatMap((item) => item.children ? flattenItems(item.children) : item);
}

/**
 * Reads native option data while retaining original option elements.
 * @param {HTMLSelectElement|HTMLOptGroupElement} node The select or group.
 * @returns {SelectMenuItem[]} The native data.
 */
export function getDomData(node) {
    return $.children(node, 'option, optgroup')
        .map((child) => {
            if ($.is(child, 'optgroup')) {
                return {
                    text: $.getProperty(child, 'label'),
                    disabled: $.getProperty(child, 'disabled'),
                    children: getDomData(child),
                };
            }

            return {
                ...$.getDataset(child),
                text: $.getProperty(child, 'label'),
                value: $.getValue(child),
                disabled: $.getProperty(child, 'disabled'),
                element: child,
            };
        });
}

/**
 * Normalizes scalar and array values using native select string keys.
 * @param {SelectMenuValue|SelectMenuValue[]|null} value The input value.
 * @returns {SelectMenuValue[]} Unique non-null values.
 */
export function normalizeValues(value) {
    const values = Array.isArray(value) ? value : [value];
    const entries = values
        .filter((entry) => entry !== null && entry !== undefined)
        .map((entry) => [String(entry), entry]);

    return [...new Map(entries).values()];
}

/**
 * Rejects malformed pages before updating the selection lookup or rendering any groups.
 * @param {*} items The remote results.
 * @returns {boolean} Whether each entry is an option or a valid group.
 */
export function validResults(items) {
    return Array.isArray(items) && items.every((item) => {
        if (!$._isPlainObject(item) || typeof item.text !== 'string') {
            return false;
        }

        return item.children == null ?
            typeof item.value === 'string' || Number.isFinite(item.value) :
            validResults(item.children);
    });
}
