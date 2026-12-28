import { expect, test } from '#test';

test.describe('SelectMenu remote results', () => {
    test.beforeEach(async ({ page }) => {
        await page.evaluate(() => {
            $.setHtml(document.body,
                '<label for="select">Fruit</label><select id="select" class="input-outline">' +
                '<option value="a">Apple</option></select>',
            );
            window.requests = [];
            window.getResults = (request) => {
                let resolve;
                let reject;
                const promise = new Promise((success, failure) => {
                    resolve = success;
                    reject = failure;
                });
                const entry = { request, resolve, reject, cancelled: false };
                promise.cancel = () => entry.cancelled = true;
                window.requests.push(entry);
                return promise;
            };
        });
    });

    test('binds search and value providers to the component', async ({ page }) => {
        await page.evaluate(() => {
            const input = $.findOne('#select');
            window.contexts = [];
            const component = UI.SelectMenu.init(input, {
                debounce: 0,
                getResults(request) {
                    window.contexts.push([request.value ?? 'search', this === UI.SelectMenu.getInstance(input)]);
                    return window.getResults(request);
                },
            });
            component.setValue('pear');
            component.show();
        });
        await expect.poll(() => page.evaluate(() => window.contexts)).toEqual([['pear', true], ['search', true]]);
    });

    test('reports a renderer failure without partial results or a loading error', async ({ page }) => {
        await page.evaluate(() => {
            const node = document.querySelector('#select');
            $.addEvent(node, 'rendererror.ui.selectmenu', (event) => window.failure = event.detail.error.message);
            UI.SelectMenu.init(node, {
                minSearch: 0,
                debounce: 0,
                getResults: () => ({ results: [{ value: 'a', text: 'Apple' }, { value: 'b', text: 'Banana' }] }),
                renderResult(item) {
                    const text = item.text ?? item;
                    if (text === 'Banana') {
                        throw new Error('Invalid renderer');
                    }
                    return text;
                },
            }).show();
        });
        await expect.poll(() => page.evaluate(() => window.failure)).toBe('Invalid renderer');
        await expect(page.getByRole('option')).toHaveCount(0);
        await expect(page.getByRole('status')).toHaveCount(0);
    });

    for (const throws of [false, true]) {
        test(`keeps the replacement search when a renderer ${throws ? 'throws' : 'returns'}`, async ({ page }) => {
            await page.evaluate((throws) => {
                const input = $.findOne('#select');
                window.terms = [];
                UI.SelectMenu.init(input, {
                    minSearch: 0,
                    debounce: 0,
                    getResults({ term }) {
                        window.terms.push(term || '');
                        return term ? new Promise(() => {}) : { results: [{ text: 'Group', children: [{ value: 'old', text: 'Old' }] }] };
                    },
                    renderResult(item) {
                        const search = document.querySelector('input');
                        if (!search.value) {
                            search.value = 'new';
                            search.dispatchEvent(new Event('input', { bubbles: true }));
                        }
                        if (throws) {
                            throw new Error('Replaced search');
                        }
                        return item.text ?? item;
                    },
                }).show();
            }, throws);

            await expect.poll(() => page.evaluate(() => window.terms)).toEqual(['', 'new']);
            await expect(page.getByRole('option')).toHaveCount(0);
            await expect(page.getByRole('status')).toHaveText('Loading..');
        });
    }

    test('evicts obsolete remote options while retaining the current selection', async ({ page }) => {
        await page.evaluate(() => {
            UI.SelectMenu.init($.findOne('#select'), {
                debounce: 0,
                getResults: window.getResults,
            }).show();
        });
        await expect.poll(() => page.evaluate(() => window.requests.length)).toBe(1);
        await page.evaluate(() => window.requests[0].resolve({ results: [{ value: 'b', text: 'Banana' }] }));
        await expect(page.getByRole('option')).toHaveText('Banana');
        await page.getByRole('searchbox').fill('pear');
        await expect.poll(() => page.evaluate(() => window.requests.length)).toBe(2);
        await page.evaluate(() => window.requests[1].resolve({ results: [{ value: 'p', text: 'Pear' }] }));
        await expect(page.getByRole('option')).toHaveText('Pear');

        await page.evaluate(() => $('#select').selectmenu('setValue', 'b'));
        expect(await page.evaluate(() => window.requests[2]?.request.value)).toBe('b');
        await expect(page.locator('#select')).toHaveValue('a');
    });

    test.describe('responses', () => {
        for (const multiple of [false, true]) {
            test(`refreshes selected labels from search responses without changing values (multiple=${multiple})`, async ({ page }) => {
                await page.evaluate((multiple) => {
                    $.setProperty('#select', 'multiple', multiple);
                    UI.SelectMenu.init($.findOne('#select'), {
                        debounce: 0,
                        getResults: window.getResults,
                    }).setValue('a');
                    window.changes = 0;
                    $.addEvent('#select', 'change.ui.selectmenu', () => window.changes++);
                }, multiple);
                await page.getByRole('combobox').click();
                await expect.poll(() => page.evaluate(() => window.requests.length)).toBe(1);
                const search = page.getByRole(multiple ? 'combobox' : 'searchbox');
                await search.fill('ap');
                await expect.poll(() => page.evaluate(() => window.requests.length)).toBe(2);
                await page.evaluate(() => window.requests[1].resolve({ results: [{ value: 'a', text: 'Apricot' }] }));
                const selection = multiple ? page.locator('.selectmenu-selection') : page.getByRole('combobox');
                await expect(selection).toHaveText('Apricot');
                await expect(page.getByRole('option')).toHaveText('Apricot');
                await expect(search).toHaveValue('ap');
                await expect(search).toBeFocused();
                expect(await page.evaluate(() => $('#select').selectmenu('getValue'))).toEqual(multiple ? ['a'] : 'a');
                expect(await page.evaluate(() => window.requests.length)).toBe(2);
                expect(await page.evaluate(() => window.changes)).toBe(0);
                await expect(page.locator('#select option')).toHaveText('Apple');
            });
        }

        test('shows no results for an empty response', async ({ page }) => {
            await page.evaluate(() => UI.SelectMenu.init($.findOne('#select'), {
                debounce: 0,
                getResults: () => ({ results: [] }),
            }).show());
            await expect(page.getByRole('status')).toHaveText('No results');
        });

        for (const state of ['enabled', 'disabled', 'missing']) {
            test(`restores the active option after a multiple selection response (${state})`, async ({ page }) => {
                await page.evaluate(() => {
                    $.setProperty('#select', 'multiple', true);
                    UI.SelectMenu.init($.findOne('#select'), {
                        closeOnSelect: false,
                        debounce: 0,
                        getResults: window.getResults,
                    }).show();
                });
                await expect.poll(() => page.evaluate(() => window.requests.length)).toBe(1);
                await page.evaluate(() => window.requests[0].resolve({ results: [
                    { value: 'a', text: 'Apple' },
                    { value: 'b', text: 'Banana' },
                ] }));
                const search = page.getByRole('combobox');
                await expect(page.getByRole('option')).toHaveCount(2);
                await search.press('ArrowDown');
                await search.press('Enter');
                await expect(page.locator('#select')).toHaveValues(['a', 'b']);
                await expect.poll(() => page.evaluate(() => window.requests.length)).toBe(2);
                await page.evaluate((state) => window.requests[1].resolve({ results: [
                    { value: 'a', text: 'Apple' },
                    ...(state === 'missing' ? [] : [{ value: 'b', text: 'Banana', disabled: state === 'disabled' }]),
                ] }), state);
                const active = page.getByRole('option', { name: state === 'enabled' ? 'Banana' : 'Apple' });
                await expect(active).toHaveClass(/focus/);
                await expect(search).toHaveAttribute('aria-activedescendant', await active.getAttribute('id'));
                await expect(search).toBeFocused();
            });
        }
    });

    test.describe('value resolution', () => {
        for (const multiple of [false, true]) {
            test(`preserves selected controls while a value lookup is pending (multiple=${multiple})`, async ({ page }) => {
                await page.evaluate((multiple) => {
                    $.setProperty('#select', 'multiple', multiple);
                    UI.SelectMenu.init($.findOne('#select'), {
                        allowClear: true,
                        getResults: window.getResults,
                    }).setValue('a');
                }, multiple);
                const clear = page.getByRole('button', { name: 'Remove selection' });
                await clear.focus();
                await page.evaluate(() => $('#select').selectmenu('setValue', 'remote'));
                await expect(clear).toBeFocused();
                const selection = page.locator('.selectmenu-selection');
                await expect(selection).toHaveText('Apple');
                expect(await page.evaluate(() => $('#select').selectmenu('getValue'))).toEqual(multiple ? ['a'] : 'a');
                await page.evaluate(() => window.requests[0].resolve({ results: [{ value: 'remote', text: 'Remote' }] }));
                await expect(selection).toHaveText('Remote');
                expect(await page.evaluate(() => $('#select').selectmenu('getValue'))).toEqual(multiple ? ['remote'] : 'remote');
            });
        }

        test('resolves numeric multiple values and adds only selected native options', async ({ page }) => {
            await page.evaluate(() => {
                const node = $.findOne('#select');
                $.setProperty(node, 'multiple', true);
                UI.SelectMenu.init(node, { getResults: window.getResults }).setValue([0, 2]);
                window.requests[0].resolve({ results: [
                    { value: 0, text: 'Zero' },
                    { value: 2, text: 'Two' },
                    { value: 3, text: 'Unused' },
                ] });
            });
            await expect(page.locator('#select')).toHaveValues(['0', '2']);
            await expect(page.locator('#select option')).toHaveCount(3);
            expect(await page.evaluate(() => window.requests[0].request.value)).toEqual([0, 2]);
            expect(await page.evaluate(() => $('#select').selectmenu('getValue'))).toEqual([0, 2]);
        });

        test('updates generated disabled state without changing authored options', async ({ page }) => {
            await page.evaluate(() => {
                $.setProperty($.findOne('#select option'), 'disabled', true);
                UI.SelectMenu.init($.findOne('#select'), {
                    getResults: window.getResults,
                    debounce: 0,
                }).setValue('remote');
                window.requests[0].resolve({ results: [{ value: 'remote', text: 'Remote', disabled: true }] });
            });
            await expect(page.locator('#select')).toHaveValue('remote');
            await expect(page.locator('#select option[value="remote"]')).toBeDisabled();
            await page.getByRole('combobox').click();
            await expect.poll(() => page.evaluate(() => window.requests.length)).toBe(2);
            await page.evaluate(() => window.requests[1].resolve({ results: [
                { value: 'remote', text: 'Remote', disabled: false },
                { value: 'a', text: 'Apple', disabled: false },
            ] }));
            await expect(page.getByRole('option', { name: 'Remote', exact: true })).toHaveAttribute('aria-disabled', 'false');
            await expect(page.locator('#select option[value="remote"]')).toBeEnabled();
            await expect(page.locator('#select option[value="a"]')).toBeDisabled();
        });

        for (const failure of ['throw', 'reject', 'malformed']) {
            test(`preserves the previous selection on a value lookup ${failure}`, async ({ page }) => {
                await page.evaluate((failure) => {
                    const instance = UI.SelectMenu.init($.findOne('#select'), {
                        getResults: () => {
                            if (failure === 'throw') {
                                throw new Error('Unavailable');
                            }
                            if (failure === 'malformed') {
                                return { results: [{ text: 'No value' }] };
                            }
                            return Promise.reject(new Error('Unavailable'));
                        },
                    });
                    instance.setValue('missing');
                }, failure);
                await expect(page.getByRole('combobox')).toHaveText('Apple');
                await expect(page.locator('#select')).toHaveValue('a');
            });
        }
    });

    test.describe('errors and retry', () => {
        for (const failure of ['throw', 'reject', 'malformed']) {
            test(`shows an error after a search ${failure} and allows retry`, async ({ page }) => {
                await page.evaluate((failure) => {
                    let first = true;
                    UI.SelectMenu.init($.findOne('#select'), {
                        debounce: 0,
                        getResults: () => {
                            if (first) {
                                first = false;
                                if (failure === 'throw') {
                                    throw new Error('Unavailable');
                                }
                                if (failure === 'malformed') {
                                    return { results: [{ text: 'Group', children: [{ text: 'No value' }] }] };
                                }
                                return Promise.reject(new Error('Unavailable'));
                            }
                            return { results: [{ value: 'b', text: 'Banana' }] };
                        },
                    });
                }, failure);
                await page.getByRole('combobox').click();
                await expect(page.getByRole('status')).toHaveText('Error loading data.');
                await page.getByRole('searchbox').fill('Ban');
                await expect(page.getByRole('option')).toHaveText('Banana');
                await expect(page.getByRole('status')).toHaveCount(0);
            });
        }
    });

    test.describe('cancellation', () => {
        test('aborts the search only when the owning form accepts a reset', async ({ page }) => {
            await page.evaluate(() => {
                const field = $.findOne('#select');
                const form = document.createElement('form');
                form.id = 'owner';
                document.body.append(form);
                field.setAttribute('form', 'owner');

                UI.SelectMenu.init(field, {
                    debounce: 0,
                    minSearch: 0,
                    getResults({ signal }) {
                        window.signal = signal;
                        return new Promise((_, reject) => {
                            signal.addEventListener('abort', () => reject(signal.reason), { once: true });
                        });
                    },
                }).show();
                form.addEventListener('reset', (event) => event.preventDefault(), { once: true });
            });

            await expect.poll(() => page.evaluate(() => window.signal instanceof window.AbortSignal)).toBe(true);
            const owner = page.locator('#owner');
            await owner.evaluate((form) => {
                form.reset();
                return new Promise((resolve) => setTimeout(resolve, 0));
            });
            expect(await page.evaluate(() => window.signal.aborted)).toBe(false);

            await owner.evaluate((form) => form.reset());
            await expect.poll(() => page.evaluate(() => window.signal.aborted)).toBe(true);
            await expect(page.getByRole('listbox')).toHaveCount(0);
        });

        test('aborts before a provider that disposes the component returns its cancel hook', async ({ page }) => {
            await page.evaluate(() => {
                const component = UI.SelectMenu.init($.findOne('#select'), {
                    debounce: 0,
                    minSearch: 0,
                    getResults(request) {
                        const pending = window.getResults(request);
                        component.dispose();
                        window.aborted = request.signal.aborted;
                        return pending;
                    },
                });
                component.show();
            });

            await expect.poll(() => page.evaluate(() => window.requests.length)).toBe(1);
            expect(await page.evaluate(() => window.aborted)).toBe(true);
            expect(await page.evaluate(() => window.requests[0].cancelled)).toBe(true);
        });

        for (const action of ['search', 'value']) {
            test(`observes rejection when a late cancel hook throws (${action})`, async ({ page }) => {
                await page.evaluate((action) => {
                    window.cancellations = 0;
                    const component = UI.SelectMenu.init($.findOne('#select'), {
                        debounce: 0,
                        minSearch: 0,
                        getResults({ signal }) {
                            const result = new Promise((resolve, reject) => {
                                signal.addEventListener('abort', () => reject(new Error('Aborted')), { once: true });
                            });
                            result.cancel = () => {
                                window.cancellations++;
                                throw new Error('Cancellation failed');
                            };
                            component.dispose();
                            return result;
                        },
                    });
                    if (action === 'search') {
                        component.show();
                    } else {
                        component.setValue('unknown');
                    }
                }, action);

                await expect.poll(() => page.evaluate(() => window.cancellations)).toBe(1);
                await expect(page.locator('.selectmenu-menu')).toHaveCount(0);
            });
        }

        test('allows an abort listener to dispose the component during hide', async ({ page }) => {
            await page.evaluate(() => {
                const component = UI.SelectMenu.init($.findOne('#select'), {
                    debounce: 0,
                    minSearch: 0,
                    getResults(request) {
                        request.signal.addEventListener('abort', () => component.dispose(), { once: true });
                        return window.getResults(request);
                    },
                });
                component.show();
            });

            await expect.poll(() => page.evaluate(() => window.requests.length)).toBe(1);
            await page.evaluate(() => $('#select').selectmenu('hide'));
            expect(await page.evaluate(() => window.requests[0].cancelled)).toBe(true);
            await expect(page.locator('#select')).toBeVisible();
        });

        test('aborts a pending value lookup on form reset and ignores a late result', async ({ page }) => {
            await page.evaluate(() => {
                const form = document.createElement('form');
                const select = $.findOne('#select');
                document.body.append(form);
                form.append(select);
                const component = UI.SelectMenu.init(select, { getResults: window.getResults });
                component.setValue('pear');
                form.reset();
            });

            await expect.poll(() => page.evaluate(() => window.requests[0].request.signal.aborted)).toBe(true);
            expect(await page.evaluate(() => window.requests[0].cancelled)).toBe(true);
            await page.evaluate(() => window.requests[0].resolve({ results: [{ value: 'pear', text: 'Pear' }] }));
            await expect(page.locator('#select')).toHaveValue('a');
            await expect(page.getByRole('combobox')).toHaveText('Apple');
        });

        test('keeps the selected value lookup active when closing the search', async ({ page }) => {
            await page.evaluate(() => {
                const component = UI.SelectMenu.init($.findOne('#select'), {
                    getResults: window.getResults,
                    debounce: 0,
                });
                component.setValue('pear');
                component.show();
            });
            await expect.poll(() => page.evaluate(() => window.requests.length)).toBe(2);
            await page.evaluate(() => $('#select').selectmenu('hide'));
            expect(await page.evaluate(() => window.requests.map(({ request }) => request.signal.aborted)))
                .toEqual([false, true]);
            await page.evaluate(() => window.requests[0].resolve({ results: [{ value: 'pear', text: 'Pear' }] }));
            await expect(page.getByRole('combobox')).toHaveText('Pear');
            await expect(page.locator('#select')).toHaveValue('pear');
        });

        test('does not start a new value lookup from an abort listener during disposal', async ({ page }) => {
            await page.evaluate(() => {
                const component = UI.SelectMenu.init($.findOne('#select'), { getResults: window.getResults });
                component.setValue('old');
                window.requests[0].request.signal.addEventListener('abort', () => component.setValue('new'));
                component.dispose();
            });
            expect(await page.evaluate(() => window.requests.length)).toBe(1);
            expect(await page.evaluate(() => window.requests[0].request.signal.aborted)).toBe(true);
        });

        test('keeps a known value selected by an abort listener during a clear', async ({ page }) => {
            await page.evaluate(() => {
                const component = UI.SelectMenu.init($.findOne('#select'), { getResults: window.getResults });
                component.setValue('old');
                window.requests[0].request.signal.addEventListener('abort', () => component.setValue('a'));
                component.setValue(null);
            });
            await expect(page.locator('#select')).toHaveValue('a');
        });

        test('keeps a newer value lookup started by an abort listener', async ({ page }) => {
            await page.evaluate(() => {
                const component = UI.SelectMenu.init($.findOne('#select'), { getResults: window.getResults });
                component.setValue('old');
                window.requests[0].request.signal.addEventListener('abort', () => component.setValue('new'));
                component.setValue('superseded');
            });
            expect(await page.evaluate(() => window.requests.map(({ request }) => request.value))).toEqual(['old', 'new']);
            await page.evaluate(() => window.requests[1].resolve({ results: [{ value: 'new', text: 'New' }] }));
            await expect(page.locator('#select')).toHaveValue('new');
        });

        test('aborts a pending search when the select becomes disabled', async ({ page }) => {
            await page.evaluate(() => UI.SelectMenu.init($.findOne('#select'), {
                getResults: window.getResults,
                debounce: 0,
            }).show());
            await expect.poll(() => page.evaluate(() => window.requests.length)).toBe(1);
            await page.evaluate(() => $.setProperty('#select', 'disabled', true));
            await expect.poll(() => page.evaluate(() => window.requests[0].request.signal.aborted)).toBe(true);
            await expect(page.getByRole('combobox')).toBeDisabled();
        });

        test('cancels an active search and ignores its result', async ({ page }) => {
            await page.evaluate(() => UI.SelectMenu.init($.findOne('#select'), {
                getResults: window.getResults,
                debounce: 0,
            }).show());
            await expect.poll(() => page.evaluate(() => window.requests.length)).toBe(1);
            await page.evaluate(() => {
                $('#select').selectmenu('hide');
                window.requests[0].resolve({ results: [{ value: 'late', text: 'Late' }] });
            });
            await expect(page.locator('.selectmenu-menu')).toHaveCount(0);
            expect(await page.evaluate(() => window.requests[0].cancelled)).toBe(true);
            expect(await page.evaluate(() => window.requests[0].request.signal.aborted)).toBe(true);
            await page.evaluate(() => $('#select').selectmenu('setValue', 'late'));
            expect(await page.evaluate(() => window.requests.length)).toBe(2);
        });

        test('shows loading and prevents stale search responses from changing the lookup', async ({ page }) => {
            await page.evaluate(() => UI.SelectMenu.init($.findOne('#select'), {
                getResults: window.getResults,
                debounce: 0,
            }));
            await page.getByRole('combobox').click();
            await expect(page.getByRole('status')).toHaveText('Loading..');
            await expect.poll(() => page.evaluate(() => window.requests.length)).toBe(1);
            await page.getByRole('searchbox').fill('new');
            await expect.poll(() => page.evaluate(() => window.requests.length)).toBe(2);
            expect(await page.evaluate(() => window.requests[1].request.offset)).toBe(0);
            expect(await page.evaluate(() => window.requests[1].request.term)).toBe('new');
            expect(await page.evaluate(() => window.requests[1].request.signal.aborted)).toBe(false);
            await page.evaluate(() => window.requests[1].resolve({ results: [{ value: 'new', text: 'New' }] }));
            await expect(page.getByRole('option')).toHaveText('New');
            await page.evaluate(() => window.requests[0].resolve({ results: [{ value: 'new', text: 'Stale label' }] }));
            await page.getByRole('option', { name: 'New', exact: true }).click();
            await expect(page.getByRole('combobox')).toHaveText('New');
            expect(await page.evaluate(() => window.requests[0].cancelled)).toBe(true);
            expect(await page.evaluate(() => window.requests[0].request.signal.aborted)).toBe(true);
        });

        test('does not restore selection focus into a newer search response', async ({ page }) => {
            await page.evaluate(() => {
                $.setProperty('#select', 'multiple', true);
                UI.SelectMenu.init($.findOne('#select'), {
                    closeOnSelect: false,
                    debounce: 0,
                    getResults: window.getResults,
                }).show();
            });
            await expect.poll(() => page.evaluate(() => window.requests.length)).toBe(1);
            await page.evaluate(() => window.requests[0].resolve({ results: [
                { value: 'a', text: 'Apple' },
                { value: 'b', text: 'Banana' },
            ] }));
            const search = page.getByRole('combobox');
            await expect(page.getByRole('option')).toHaveCount(2);
            await search.press('ArrowDown');
            await search.press('Enter');
            await expect.poll(() => page.evaluate(() => window.requests.length)).toBe(2);
            await search.fill('fruit');
            await expect.poll(() => page.evaluate(() => window.requests.length)).toBe(3);
            await page.evaluate(() => {
                window.requests[1].resolve({ results: [{ value: 'b', text: 'Old banana' }] });
                window.requests[2].resolve({ results: [
                    { value: 'd', text: 'Date' },
                    { value: 'b', text: 'Banana' },
                ] });
            });
            await expect(page.getByRole('option')).toHaveText(['Date', 'Banana']);
            await expect(page.getByRole('option', { name: 'Date' })).toHaveClass(/focus/);
        });

        test('applies only the latest remote value response', async ({ page }) => {
            await page.evaluate(() => {
                const instance = UI.SelectMenu.init($.findOne('#select'), { getResults: window.getResults });
                instance.setValue('old');
                instance.setValue('new');
                window.requests[1].resolve({ results: [{ value: 'new', text: 'New' }] });
            });
            await expect(page.getByRole('combobox')).toHaveText('New');
            await page.evaluate(() => window.requests[0].resolve({ results: [
                { value: 'old', text: 'Old' },
                { value: 'new', text: 'Stale label' },
            ] }));
            await expect(page.locator('#select')).toHaveValue('new');
            expect(await page.evaluate(() => $('#select').selectmenu('data').text)).toBe('New');
            expect(await page.evaluate(() => window.requests[0].cancelled)).toBe(true);
            expect(await page.evaluate(() => window.requests[0].request.signal.aborted)).toBe(true);
        });

        test('invalidates a pending lookup when a known value is selected', async ({ page }) => {
            await page.evaluate(() => {
                const instance = UI.SelectMenu.init($.findOne('#select'), { getResults: window.getResults });
                instance.setValue('remote');
                instance.setValue(null);
                window.requests[0].resolve({ results: [{ value: 'remote', text: 'Remote' }] });
            });
            await expect(page.locator('#select')).toHaveValue('');
            expect(await page.evaluate(() => $('#select').selectmenu('getValue'))).toBeNull();
            expect(await page.evaluate(() => window.requests[0].cancelled)).toBe(true);
            expect(await page.evaluate(() => window.requests[0].request.signal.aborted)).toBe(true);
        });

        test('cancels searches and ignores callbacks after disposal', async ({ page }) => {
            await page.evaluate(() => UI.SelectMenu.init($.findOne('#select'), {
                getResults: window.getResults,
                debounce: 0,
            }).show());
            await expect.poll(() => page.evaluate(() => window.requests.length)).toBe(1);
            await page.evaluate(() => {
                $('#select').selectmenu('dispose');
                window.requests[0].resolve({ results: [{ value: 'late', text: 'Late' }] });
            });
            expect(await page.evaluate(() => window.requests[0].cancelled)).toBe(true);
            expect(await page.evaluate(() => window.requests[0].request.signal.aborted)).toBe(true);
            await expect(page.locator('.selectmenu-menu, .selectmenu-toggle')).toHaveCount(0);
            await expect(page.locator('#select')).toHaveValue('a');
        });

        test('cancels a value lookup and leaves the native control reusable', async ({ page }) => {
            await page.evaluate(() => {
                const instance = UI.SelectMenu.init($.findOne('#select'), { getResults: window.getResults });
                instance.setValue('remote');
                instance.dispose();
                UI.SelectMenu.init($.findOne('#select'));
                window.requests[0].resolve({ results: [{ value: 'remote', text: 'Remote' }] });
            });
            expect(await page.evaluate(() => window.requests[0].cancelled)).toBe(true);
            expect(await page.evaluate(() => window.requests[0].request.signal.aborted)).toBe(true);
            await expect(page.getByRole('combobox')).toHaveText('Apple');
            await expect(page.locator('#select option')).toHaveCount(1);
        });

        for (const type of ['search', 'value']) {
            test(`completes disposal when ${type} cancellation throws`, async ({ page }) => {
                await page.evaluate((type) => {
                    window.instance = UI.SelectMenu.init($.findOne('#select'), {
                        debounce: 0,
                        getResults(request) {
                            const result = window.getResults(request);
                            const cancel = result.cancel;
                            result.cancel = () => {
                                cancel();
                                throw new Error('Cancellation failed');
                            };
                            return result;
                        },
                    });
                    if (type === 'search') {
                        window.instance.show();
                    } else {
                        window.instance.setValue('remote');
                    }
                }, type);
                await expect.poll(() => page.evaluate(() => window.requests.length)).toBe(1);
                await page.evaluate(() => window.instance.dispose());
                expect(await page.evaluate(() => window.instance.node)).toBeNull();
                expect(await page.evaluate(() => $.hasData('#select', 'selectmenu'))).toBe(false);
                expect(await page.evaluate(() => window.requests[0].cancelled)).toBe(true);
                expect(await page.evaluate(() => window.requests[0].request.signal.aborted)).toBe(true);
                await expect(page.locator('.selectmenu-container, .selectmenu-menu')).toHaveCount(0);
                await expect(page.locator('#select')).not.toHaveClass(/visually-hidden/);
                await page.evaluate(() => {
                    UI.SelectMenu.init($.findOne('#select'));
                    window.requests[0].resolve({ results: [{ value: 'late', text: 'Late' }] });
                });
                await expect(page.getByRole('combobox')).toHaveText('Apple');
                await expect(page.locator('#select option')).toHaveCount(1);
            });
        }
    });

    test.describe('pagination', () => {
        test('loads another page when the results are too short to scroll', async ({ page }) => {
            await page.evaluate(() => UI.SelectMenu.init($.findOne('#select'), {
                getResults: window.getResults,
                debounce: 0,
            }).show());
            await expect.poll(() => page.evaluate(() => window.requests.length)).toBe(1);
            await page.evaluate(() => window.requests[0].resolve({ results: [{ value: 'x', text: 'Extra' }], showMore: true }));
            await expect(page.getByRole('option')).toHaveText('Extra');
            await expect.poll(() => page.evaluate(() => window.requests.length)).toBe(2);
            expect(await page.evaluate(() => window.requests[1].request.offset)).toBe(1);
            expect(await page.evaluate(() => {
                const [first, next] = window.requests.map(({ request }) => request.signal);
                return first !== next && !first.aborted && !next.aborted;
            })).toBe(true);
            await page.evaluate(() => window.requests[1].resolve({ results: [{ value: 'y', text: 'Another' }] }));
            await expect(page.getByRole('option')).toHaveText(['Extra', 'Another']);
            await page.getByRole('option', { name: 'Another' }).click();
            await expect(page.locator('#select')).toHaveValue('y');
        });

        test('paginates on scrolling and retains grouped and disabled results', async ({ page }) => {
            await page.evaluate(() => UI.SelectMenu.init($.findOne('#select'), {
                getResults: window.getResults,
                debounce: 0,
                maxHeight: '70px',
            }).show());
            await expect.poll(() => page.evaluate(() => window.requests.length)).toBe(1);
            await page.evaluate(() => window.requests[0].resolve({
                results: [{ text: 'First group', children: Array.from({ length: 10 }, (_, value) => ({ value, text: `Item ${value}` })) }],
                showMore: true,
            }));
            await expect(page.getByRole('option')).toHaveCount(10);
            await page.getByRole('listbox').evaluate((node) => node.scrollTop = node.scrollHeight);
            await expect.poll(() => page.evaluate(() => window.requests.length)).toBe(2);
            expect(await page.evaluate(() => window.requests[1].request.offset)).toBe(1);
            await page.evaluate(() => window.requests[1].resolve({
                results: [{ text: 'Second group', disabled: true, children: [{ value: 'last', text: 'Last' }] }],
            }));
            await expect(page.getByRole('option')).toHaveCount(11);
            await expect(page.getByRole('group', { name: 'Second group' })).toBeVisible();
            await expect(page.getByRole('option', { name: 'Last', exact: true })).toHaveAttribute('aria-disabled', 'true');
            await expect(page.getByRole('status')).toHaveCount(0);
        });

        test.describe('automatic pagination', () => {
            test.use({ mockClock: true });

            for (const { name, respond, status } of [
                {
                    name: 'empty',
                    respond: () => window.requests[1].resolve({ results: [], showMore: true }),
                    status: [],
                },
                {
                    name: 'error',
                    respond: () => window.requests[1].reject(new Error('Unavailable')),
                    status: ['Error loading data.'],
                },
            ]) {
                test(`stops automatic pagination after an ${name} page`, async ({ page }) => {
                    await page.evaluate(() => UI.SelectMenu.init($.findOne('#select'), {
                        getResults: window.getResults,
                        debounce: 0,
                    }).show());
                    await page.clock.runFor(1);
                    await page.evaluate(() => window.requests[0].resolve({ results: [{ value: 'x', text: 'Extra' }], showMore: true }));
                    await page.clock.runFor(300);
                    expect(await page.evaluate(() => window.requests.length)).toBe(2);
                    await page.evaluate(respond);
                    await page.clock.runFor(1000);
                    expect(await page.evaluate(() => window.requests.length)).toBe(2);
                    await expect(page.getByRole('option')).toHaveText('Extra');
                    await expect(page.getByRole('status')).toHaveText(status);
                });
            }
        });
    });

    test.describe('debounce', () => {
        test.use({ mockClock: true });

        test.beforeEach(async ({ page }) => {
            await page.evaluate(() => UI.SelectMenu.init($.findOne('#select'), {
                getResults: window.getResults,
                debounce: 250,
                minSearch: 2,
            }).show());
        });

        test('coalesces searches into the latest term', async ({ page }) => {
            await page.getByRole('searchbox').fill('ap');
            await page.clock.runFor(100);
            await page.getByRole('searchbox').fill('app');
            await page.clock.runFor(249);
            expect(await page.evaluate(() => window.requests.length)).toBe(0);

            await page.clock.runFor(2);
            expect(await page.evaluate(() => window.requests.length)).toBe(1);
            expect(await page.evaluate(() => window.requests[0].request.term)).toBe('app');
        });

        test('cancels a queued search below minSearch', async ({ page }) => {
            await page.getByRole('searchbox').fill('banana');
            await page.getByRole('searchbox').fill('b');
            await page.clock.runFor(251);

            expect(await page.evaluate(() => window.requests.length)).toBe(0);
        });

        test('cancels a queued search on disposal', async ({ page }) => {
            await page.getByRole('searchbox').fill('cherry');
            await page.evaluate(() => $('#select').selectmenu('dispose'));
            await page.clock.runFor(251);

            expect(await page.evaluate(() => window.requests.length)).toBe(0);
        });
    });
});
