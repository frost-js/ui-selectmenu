import { expect, test } from '#test';

test.describe('SelectMenu', () => {
    test.beforeEach(async ({ page }) => {
        await page.evaluate(() => {
            $.setHtml(document.body,
                '<button id="outside">Outside</button>' +
                '<br>' +
                '<label for="select">Fruit</label>' +
                '<select id="select" class="input-outline">' +
                '<option value="a">Apple</option><option value="b">Banana</option>' +
                '<option value="c" disabled>Cherry</option></select>',
            );
        });
    });

    test.describe('#init', () => {
        for (const { name, init } of [
            { name: 'class', init: () => UI.SelectMenu.init($.findOne('#select')) },
            { name: 'QuerySet', init: () => $('#select').selectmenu() },
        ]) {
            test(`creates and registers a SelectMenu (${name})`, async ({ page }) => {
                const instance = await page.evaluateHandle(init);
                expect(await instance.evaluate((value) => value instanceof UI.SelectMenu)).toBe(true);
                expect(await instance.evaluate((value) => $.getData('#select', 'selectmenu') === value)).toBe(true);
                expect(await instance.evaluate((value) => Object.isFrozen(value.options))).toBe(true);
                await expect(page.getByRole('combobox', { name: 'Fruit' })).toHaveText('Apple');
                await expect(page.locator('#select option')).toHaveCount(3);
            });
        }

        for (const multiple of [false, true]) {
            test(`transfers native focus on initialization (multiple=${multiple})`, async ({ page }) => {
                await page.evaluate((multiple) => {
                    const node = $.findOne('#select');
                    $.setProperty(node, 'multiple', multiple);
                    $.focus(node);
                    UI.SelectMenu.init(node);
                }, multiple);

                await expect(page.getByRole('combobox')).toBeFocused();
                await expect(page.locator('.selectmenu-toggle, .selectmenu-multi')).toHaveClass(/focus/);
                await expect(page.locator('.selectmenu-menu')).toHaveCount(0);
            });

            test(`preserves outside focus on initialization (multiple=${multiple})`, async ({ page }) => {
                await page.locator('#outside').focus();
                await page.evaluate((multiple) => {
                    const node = $.findOne('#select');
                    $.setProperty(node, 'multiple', multiple);
                    UI.SelectMenu.init(node);
                }, multiple);

                await expect(page.locator('#outside')).toBeFocused();
                await expect(page.locator('.selectmenu-toggle, .selectmenu-multi')).not.toHaveClass(/focus/);
            });
        }

        test('reuses an existing instance and respects data options', async ({ page }) => {
            expect(await page.evaluate(() => {
                const node = $.findOne('#select');
                $.setDataset(node, 'uiPlaceholder', 'Choose fruit');
                const first = UI.SelectMenu.init(node);
                const second = UI.SelectMenu.init(node, { placeholder: 'Ignored' });
                return { sameInstance: first === second, placeholder: second.getPlaceholder() };
            })).toEqual({ sameInstance: true, placeholder: 'Choose fruit' });
            await expect(page.getByRole('combobox')).toHaveCount(1);
        });

        test('initializes multiple nodes and returns the first instance through QuerySet', async ({ page }) => {
            expect(await page.evaluate(() => {
                const first = $.findOne('#select');
                const [second] = $.clone(first);
                $.setProperty(second, 'id', 'second');
                $.after(first, second);
                const instance = $('select').selectmenu();
                return {
                    returnedFirst: instance === $.getData(first, 'selectmenu'),
                    secondInitialized: $.getData(second, 'selectmenu') instanceof UI.SelectMenu,
                };
            })).toEqual({ returnedFirst: true, secondInitialized: true });
            await expect(page.getByRole('combobox')).toHaveCount(2);
        });

        test('rejects non-element arguments without disturbing an existing instance', async ({ page }) => {
            const state = await page.evaluate(() => {
                const node = $.findOne('#select');
                const instance = UI.SelectMenu.init(node);
                const html = $.getHtml(document.body);
                const errors = [];

                for (const [name, argument] of [
                    ['null', null],
                    ['undefined', undefined],
                    ['selector', '#select'],
                    ['malformed selector', '['],
                    ['array', [node]],
                    ['QuerySet', $('#select')],
                    ['document', document],
                    ['text node', document.createTextNode('text')],
                ]) {
                    for (const [method, init] of [
                        ['constructor', (node) => new UI.SelectMenu(node)],
                        ['init', (node) => UI.SelectMenu.init(node)],
                    ]) {
                        let message = null;

                        try {
                            init(argument);
                        } catch (error) {
                            message = `${error.name}: ${error.message}`;
                        }

                        errors.push({ name, method, message });
                    }
                }

                return {
                    errors,
                    unchanged: $.getHtml(document.body) === html &&
                        $.getData(node, UI.SelectMenu.DATA_KEY) === instance,
                };
            });

            for (const { name, method, message } of state.errors) {
                expect(message, `${name} (${method})`).toBe('TypeError: SelectMenu must be created on a select element.');
            }
            expect(state.unchanged).toBe(true);
        });

        test('rejects non-select nodes without leaving a registered instance', async ({ page }) => {
            expect(await page.evaluate(() => {
                const node = $.findOne('#outside');
                try {
                    UI.SelectMenu.init(node);
                } catch (error) {
                    return error.message;
                }
            })).toBe('SelectMenu must be created on a select element.');
            expect(await page.evaluate(() => $.hasData('#outside', 'selectmenu'))).toBe(false);
        });

        test('inherits labels, descriptions, required state, and initial values', async ({ page }) => {
            await page.evaluate(() => {
                const node = $.findOne('#select');
                $.setProperty(node, 'required', true);
                $.setAttribute(node, 'aria-describedby', 'help');
                $.setValue(node, 'b');
                UI.SelectMenu.init(node);
            });
            const control = page.getByRole('combobox', { name: 'Fruit' });
            await expect(control).toHaveText('Banana');
            await expect(control).toHaveAttribute('aria-describedby', 'help');
            await expect(control).toHaveAttribute('aria-required', 'true');
            await page.getByText('Fruit', { exact: true }).click();
            await expect(control).toBeFocused();
        });

        test.describe('failed initialization', () => {
            test.beforeEach(async ({ page }) => {
                await page.evaluate(() => {
                    $.setHtml(document.body,
                        '<form id="lifecycle-form"><label for="lifecycle-input">Label</label>' +
                        '<select id="lifecycle-input" tabindex="7" aria-hidden="false" aria-describedby="hint" multiple>' +
                        '<option value="a" selected>A</option></select></form>',
                    );
                    window.resetCalls = 0;
                    $.addEvent('#lifecycle-form', 'reset.ui.selectmenu', () => window.resetCalls++);
                    window.documentCalls = 0;
                    $.addEvent(document, 'mousedown.ui.selectmenu', () => window.documentCalls++);
                });
            });

            test('rolls back invalid data', async ({ page }) => {
                await expect(page.evaluate(() =>
                    UI.SelectMenu.init($.findOne('#lifecycle-input'), { data: [null] }),
                )).rejects.toThrow();

                expect(await page.evaluate(() => $.hasData('#lifecycle-input', 'selectmenu'))).toBe(false);
                await expect(page.locator('#lifecycle-input')).not.toHaveClass(/\bvisually-hidden\b/);
                await expect(page.locator('#lifecycle-input')).toHaveAttribute('tabindex', '7');
                await expect(page.locator('#lifecycle-input')).toHaveAttribute('aria-hidden', 'false');
                await expect(page.locator('#lifecycle-input')).toHaveAttribute('aria-describedby', 'hint');
                await expect(page.locator('#lifecycle-form > label')).not.toHaveAttribute('id');
                await expect(page.locator('#lifecycle-form > *')).toHaveCount(2);

                await page.evaluate(() => $.triggerEvent('#lifecycle-form', 'reset.ui.selectmenu'));
                expect(await page.evaluate(() => window.resetCalls)).toBe(1);
                await page.evaluate(() => $.triggerEvent(document, 'mousedown.ui.selectmenu'));
                expect(await page.evaluate(() => window.documentCalls)).toBe(1);

                expect(await page.evaluate(() => {
                    const node = $.findOne('#lifecycle-input');
                    const instance = UI.SelectMenu.init(node);
                    return $.getData(node, 'selectmenu') === instance;
                })).toBe(true);
            });

            test('rolls back a sanitizer failure', async ({ page }) => {
                await expect(page.evaluate(() =>
                    UI.SelectMenu.init($.findOne('#lifecycle-input'), { sanitize: () => {
                        throw new Error('Sanitizer failed');
                    } }),
                )).rejects.toThrow();

                expect(await page.evaluate(() => $.hasData('#lifecycle-input', 'selectmenu'))).toBe(false);
                await expect(page.locator('#lifecycle-input')).not.toHaveClass(/\bvisually-hidden\b/);
                await expect(page.locator('#lifecycle-input')).toHaveAttribute('tabindex', '7');
                await expect(page.locator('#lifecycle-input')).toHaveAttribute('aria-hidden', 'false');
                await expect(page.locator('#lifecycle-input')).toHaveAttribute('aria-describedby', 'hint');
                await expect(page.locator('#lifecycle-form > label')).not.toHaveAttribute('id');
                await expect(page.locator('#lifecycle-form > *')).toHaveCount(2);

                await page.evaluate(() => $.triggerEvent('#lifecycle-form', 'reset.ui.selectmenu'));
                expect(await page.evaluate(() => window.resetCalls)).toBe(1);
                await page.evaluate(() => $.triggerEvent(document, 'mousedown.ui.selectmenu'));
                expect(await page.evaluate(() => window.documentCalls)).toBe(1);

                expect(await page.evaluate(() => {
                    const node = $.findOne('#lifecycle-input');
                    const instance = UI.SelectMenu.init(node);
                    return $.getData(node, 'selectmenu') === instance;
                })).toBe(true);
            });
        });
    });

    test.describe('#dispose', () => {
        for (const { name, dispose } of [
            { name: 'class', dispose: () => $.getData('#select', 'selectmenu').dispose() },
            { name: 'QuerySet', dispose: () => $('#select').selectmenu('dispose') },
        ]) {
            test(`restores the native select and permits reinitialization (${name})`, async ({ page }) => {
                const state = await page.evaluateHandle(() => {
                    const node = $.findOne('#select');
                    $.setProperty(node, 'tabIndex', 4);
                    const option = node.options[0];
                    const instance = UI.SelectMenu.init(node);
                    instance.setValue('b');
                    $.addClass(node, 'runtime');
                    instance.show();
                    return { instance, option };
                });
                await page.evaluate(dispose);
                expect(await state.evaluate(({ instance }) => instance.node)).toBeNull();
                expect(await state.evaluate(({ instance }) => instance.options)).toBeNull();
                expect(await state.evaluate(({ option }) => $.findOne('#select').options[0] === option)).toBe(true);
                await expect(page.locator('#select')).toHaveClass('input-outline runtime');
                await expect(page.locator('#select')).toHaveAttribute('tabindex', '4');
                await expect(page.locator('#select')).not.toHaveAttribute('aria-hidden');
                await expect(page.locator('#select')).toHaveValue('b');
                await expect(page.locator('.selectmenu-menu')).toHaveCount(0);
                await expect(page.locator('.selectmenu-toggle')).toHaveCount(0);
                await page.evaluate(() => UI.SelectMenu.init($.findOne('#select')));
                await expect(page.getByRole('combobox', { name: 'Fruit' })).toHaveText('Banana');
            });
        }

        test('preserves existing visibility and accessibility attributes', async ({ page }) => {
            await page.evaluate(() => {
                const node = $.findOne('#select');
                $.addClass(node, 'visually-hidden');
                $.setAttribute(node, 'aria-hidden', 'false');
                const instance = UI.SelectMenu.init(node);
                $.removeClass(node, 'visually-hidden');
                instance.dispose();
                instance.dispose();
            });
            await expect(page.locator('#select')).toHaveClass('input-outline visually-hidden');
            await expect(page.locator('#select')).not.toHaveAttribute('tabindex');
            await expect(page.locator('#select')).toHaveAttribute('aria-hidden', 'false');
        });

        test('does not remove another instance or consumer change listeners', async ({ page }) => {
            await page.evaluate(() => {
                $.append(document.body, '<select id="second"><option>Other</option></select>');
                $('select').selectmenu();
                window.changes = 0;
                $.addEvent('#select', 'change.ui.selectmenu', () => window.changes++);
                $('#select').selectmenu('dispose');
                $.triggerEvent('#select', 'change.ui.selectmenu');
                $('#second').selectmenu('show');
            });
            expect(await page.evaluate(() => window.changes)).toBe(1);
            await expect(page.getByRole('option', { name: 'Other' })).toBeVisible();
            await page.locator('#outside').click();
            await expect(page.locator('.selectmenu-menu')).toHaveCount(0);
        });

        test('disposes automatically when fQuery removes the native control', async ({ page }) => {
            await page.evaluate(() => {
                UI.SelectMenu.init($.findOne('#select')).show();
                $.remove('#select');
            });
            await expect(page.locator('.selectmenu-menu, .selectmenu-toggle')).toHaveCount(0);
        });
    });

    test.describe('#data', () => {
        test('returns copied metadata without internal elements', async ({ page }) => {
            expect(await page.evaluate(() => {
                const instance = UI.SelectMenu.init($.findOne('#select'), { data: [{ value: 1, text: 'One', extra: 'metadata' }] });
                instance.setValue(1);
                const data = instance.data();
                data.text = 'Changed';
                return instance.data();
            })).toEqual({ value: 1, text: 'One', extra: 'metadata', disabled: false });
            await expect(page.getByRole('combobox')).toHaveText('One');
        });
    });

    for (const method of ['disable', 'enable']) {
        test.describe(`#${method}`, () => {
            test('synchronizes native and generated disabled state', async ({ page }) => {
                await page.evaluate((method) => {
                    const node = $.findOne('#select');
                    const instance = UI.SelectMenu.init(node, { allowClear: true });
                    instance.disable();
                    instance[method]();
                }, method);
                const enabled = method === 'enable';
                await expect(page.locator('#select')).toBeEnabled({ enabled });
                await expect(page.getByRole('combobox')).toBeEnabled({ enabled });
                await expect(page.getByRole('button', { name: 'Remove selection' })).toBeEnabled({ enabled });
            });
        });
    }

    test.describe('#getValue', () => {
        test('returns a copy of multiple values', async ({ page }) => {
            expect(await page.evaluate(() => {
                const node = $.findOne('#select');
                $.setProperty(node, 'multiple', true);
                const instance = UI.SelectMenu.init(node);
                instance.setValue(['a', 'b']);
                const values = instance.getValue();
                values.pop();
                return instance.getValue().length;
            })).toBe(2);
            await expect(page.locator('#select')).toHaveValues(['a', 'b']);
        });
    });

    test.describe('#hide', () => {
        test('updates visibility and expanded state', async ({ page }) => {
            await page.evaluate(() => {
                const instance = UI.SelectMenu.init($.findOne('#select'));

                instance.show();
                instance.hide();
            });

            await expect(page.getByRole('combobox')).toHaveAttribute('aria-expanded', 'false');
            await expect(page.locator('.selectmenu-menu')).toHaveCount(0);
        });
    });

    test.describe('#setMaxSelections', () => {
        test('normalizes selection and exposes the updated limit', async ({ page }) => {
            expect(await page.evaluate(() => {
                const node = $.findOne('#select');
                $.setProperty(node, 'multiple', true);
                const instance = UI.SelectMenu.init(node);
                instance.setValue(['a', 'b']);
                instance.setMaxSelections(1);
                return instance.getMaxSelections();
            })).toBe(1);
            await expect(page.locator('#select')).toHaveValues(['a']);
        });
    });

    test.describe('#setPlaceholder', () => {
        test('updates an empty selection without discarding valid values', async ({ page }) => {
            expect(await page.evaluate(() => {
                const instance = UI.SelectMenu.init($.findOne('#select'));
                instance.setValue(null);
                instance.setPlaceholder('Choose fruit');
                return instance.getPlaceholder();
            })).toBe('Choose fruit');
            await expect(page.getByRole('combobox')).toHaveText('Choose fruit');
        });
    });

    test.describe('#setValue', () => {
        for (const { name, value, expected } of [
            { name: 'null clears the selection', value: null, expected: [] },
            { name: 'a scalar selects one option', value: 'a', expected: ['a'] },
            { name: 'an array selects multiple options', value: ['a', 'b'], expected: ['a', 'b'] },
            { name: 'duplicates and unknown values are ignored', value: ['a', 'a', 'missing'], expected: ['a'] },
        ]) {
            test(`normalizes multiple values (${name})`, async ({ page }) => {
                await page.evaluate((value) => {
                    const node = $.findOne('#select');
                    $.setProperty(node, 'multiple', true);
                    const instance = UI.SelectMenu.init(node);
                    instance.setValue(value);
                }, value);
                await expect(page.locator('#select')).toHaveValues(expected);
            });
        }

        test('preserves multiple search focus and caret while updating selections', async ({ page }) => {
            await page.evaluate(() => {
                $.setProperty('#select', 'multiple', true);
                UI.SelectMenu.init($.findOne('#select')).show();
            });
            const search = page.getByRole('combobox');
            await search.fill('Banana');
            await search.evaluate((input) => {
                input.setSelectionRange(1, 4);
                window.focusEvents = [];
                input.addEventListener('focus', () => window.focusEvents.push('focus'));
                input.addEventListener('blur', () => window.focusEvents.push('blur'));
            });

            for (const values of [['a', 'b'], []]) {
                await page.evaluate((values) => $('#select').selectmenu('setValue', values), values);
                await expect(page.locator('#select')).toHaveValues(values);
                await expect(search).toBeFocused();
                await expect(search).toHaveValue('Banana');
                expect(await search.evaluate((input) => [input.selectionStart, input.selectionEnd])).toEqual([1, 4]);
                expect(await page.evaluate(() => window.focusEvents)).toEqual([]);
            }
        });

        for (const value of [0, '', '__proto__', 'constructor', 'toString', 'null']) {
            test(`supports the value ${JSON.stringify(value)}`, async ({ page }) => {
                expect(await page.evaluate((value) => {
                    const instance = UI.SelectMenu.init($.findOne('#select'), {
                        data: [{ value, text: 'Selected item' }],
                    });
                    instance.setValue(value);
                    return instance.getValue();
                }, value)).toBe(value);
                await expect(page.getByRole('combobox')).toHaveText('Selected item');
                await expect(page.locator('#select')).toHaveValue(String(value));
                await page.evaluate(() => $('#select').selectmenu('setValue', null));
                expect(await page.evaluate(() => $('#select').selectmenu('data'))).toBeNull();
            });
        }
    });

    for (const method of ['show', 'toggle']) {
        test.describe(`#${method}`, () => {
            test('updates visibility and expanded state', async ({ page }) => {
                await page.evaluate((method) => {
                    const instance = UI.SelectMenu.init($.findOne('#select'));
                    instance[method]();
                }, method);
                await expect(page.getByRole('combobox')).toHaveAttribute('aria-expanded', 'true');
                await expect(page.locator('.selectmenu-menu')).toHaveCount(1);
            });
        });
    }

    test.describe('#update', () => {
        test('updates an appended full-width menu and returns the instance', async ({ page }) => {
            expect(await page.evaluate(() => {
                const instance = UI.SelectMenu.init($.findOne('#select'), { appendTo: document.body, fullWidth: true });
                instance.show();
                return instance.update() === instance;
            })).toBe(true);
            await expect(page.locator('body > .selectmenu-menu')).toBeVisible();
            const control = await page.getByRole('combobox').boundingBox();
            await expect(page.locator('.selectmenu-menu')).toHaveCSS('width', `${control.width}px`);
        });
    });

    test.describe('events', () => {
        test('emits lifecycle events in order and user change exactly once', async ({ page }) => {
            await page.evaluate(() => {
                window.events = [];
                window.changeSkipUpdate = null;
                const node = $.findOne('#select');
                for (const event of ['show', 'shown', 'hide', 'hidden', 'change']) {
                    $.addEvent(node, `${event}.ui.selectmenu`, (event) => {
                        window.events.push(event.type);
                        if (event.type === 'change') {
                            window.changeSkipUpdate = event.skipUpdate;
                        }
                    });
                }
                UI.SelectMenu.init(node).setValue('a');
            });
            await page.getByRole('combobox').click();
            await expect.poll(() => page.evaluate(() => window.events.join(','))).toBe('show,shown');
            await page.getByRole('option', { name: 'Banana' }).click();
            await expect.poll(() => page.evaluate(() => window.events.join(','))).toBe('show,shown,change,hide,hidden');
            expect(await page.evaluate(() => window.changeSkipUpdate)).toBe(true);
        });

        for (const event of ['show', 'hide']) {
            test(`honors cancellation of ${event}`, async ({ page }) => {
                await page.evaluate((event) => {
                    const node = $.findOne('#select');
                    const instance = UI.SelectMenu.init(node);
                    if (event === 'hide') {
                        instance.show();
                    }
                    $.addEvent(node, `${event}.ui.selectmenu`, (event) => event.preventDefault());
                    instance[event]();
                }, event);
                await expect(page.getByRole('combobox')).toHaveAttribute('aria-expanded', String(event === 'hide'));
            });
        }

        for (const event of ['show', 'shown', 'hide', 'hidden', 'change']) {
            test(`allows disposal in ${event} listeners`, async ({ page }) => {
                await page.evaluate((event) => {
                    const node = $.findOne('#select');
                    const instance = UI.SelectMenu.init(node);
                    $.addEvent(node, `${event}.ui.selectmenu`, () => instance.dispose());
                    instance.show();
                }, event);
                if (event === 'change') {
                    await page.getByRole('option', { name: 'Banana' }).click();
                } else if (['hide', 'hidden'].includes(event)) {
                    await page.evaluate(() => $('#select').selectmenu('hide'));
                }
                await expect(page.locator('.selectmenu-toggle, .selectmenu-menu')).toHaveCount(0);
            });
        }

        test('settles interrupted opening and closing transitions without stale events', async ({ page }) => {
            await page.emulateMedia({ reducedMotion: 'no-preference' });
            await page.evaluate(() => {
                window.events = [];
                const node = $.findOne('#select');
                for (const event of ['shown', 'hidden']) {
                    $.addEvent(node, `${event}.ui.selectmenu`, () => window.events.push(event));
                }
                const instance = UI.SelectMenu.init(node, { duration: 30 });
                instance.show();
                instance.hide();
                instance.show();
            });
            await expect.poll(() => page.evaluate(() => window.events.join(','))).toBe('shown');
            await expect(page.getByRole('combobox')).toHaveAttribute('aria-expanded', 'true');
        });
    });

    test.describe('user events', () => {
        test('binds local search callbacks to the control and protects the original labels', async ({ page }) => {
            await page.evaluate(() => {
                const control = UI.SelectMenu.init($.findOne('#select'), {
                    isMatch(item, term) {
                        item.text = 'Changed';
                        return this === control && term === 'fruit' && !item.disabled;
                    },
                    sortResults(a, b, term) {
                        return this === control && term === 'fruit' ? b.text.localeCompare(a.text) : 0;
                    },
                });
                control.show();
            });
            await page.getByRole('searchbox').fill('fruit');
            await expect(page.getByRole('option')).toHaveText(['Banana', 'Apple']);
        });

        test('does not emit a change when selecting the same single value', async ({ page }) => {
            await page.evaluate(() => {
                window.changes = 0;
                $.addEvent('#select', 'change.ui.selectmenu', () => window.changes++);
                UI.SelectMenu.init($.findOne('#select')).show();
            });
            await page.getByRole('option', { name: 'Apple', exact: true }).click();
            expect(await page.evaluate(() => window.changes)).toBe(0);
            await expect(page.locator('#select')).toHaveValue('a');
        });

        test('toggles multiple choices and removes chips with the keyboard', async ({ page }) => {
            await page.evaluate(() => {
                const node = $.findOne('#select');
                $.setProperty(node, 'multiple', true);
                const instance = UI.SelectMenu.init(node, { closeOnSelect: false });
                instance.setValue(['a']);
                instance.show();
            });
            await page.getByRole('option', { name: 'Banana' }).click();
            await expect(page.locator('#select')).toHaveValues(['a', 'b']);
            await page.getByRole('option', { name: 'Apple', exact: true }).click();
            await expect(page.locator('#select')).toHaveValues(['b']);
            await page.getByRole('button', { name: 'Remove selection' }).press('Enter');
            await expect(page.locator('#select')).toHaveValues([]);
            await expect(page.getByRole('combobox')).toBeFocused();
        });

        test('navigates options with correct ARIA references and skips disabled choices', async ({ page }) => {
            await page.evaluate(() => UI.SelectMenu.init($.findOne('#select')));
            const control = page.getByRole('combobox');
            await control.press('ArrowDown');
            const search = page.getByRole('searchbox');
            await expect(search).toBeFocused();
            await search.press('ArrowDown');
            const banana = page.getByRole('option', { name: 'Banana' });
            await expect(search).toHaveAttribute('aria-activedescendant', await banana.getAttribute('id'));
            await search.press('ArrowDown');
            await expect(banana).toHaveClass(/focus/);
            await search.press('Enter');
            await expect(page.locator('#select')).toHaveValue('b');
            await expect(control).toBeFocused();
        });

        test('keeps a multiple option active when Enter selects and deselects it', async ({ page }) => {
            await page.evaluate(() => {
                $.setProperty('#select', 'multiple', true);
                $.append('#select', $.create('option', { value: 'd', text: 'Date' }));
                const instance = UI.SelectMenu.init($.findOne('#select'), { closeOnSelect: false });
                instance.setValue([]);
                instance.show();
            });
            const search = page.getByRole('combobox');
            await search.press('ArrowDown');
            const banana = page.getByRole('option', { name: 'Banana' });

            for (const values of [['b'], []]) {
                await search.press('Enter');
                await expect(page.locator('#select')).toHaveValues(values);
                await expect(search).toBeFocused();
                await expect(banana).toHaveClass(/focus/);
                await expect(search).toHaveAttribute('aria-activedescendant', await banana.getAttribute('id'));
            }

            await search.press('ArrowDown');
            await expect(page.getByRole('option', { name: 'Date' })).toHaveClass(/focus/);
        });

        test('keeps the selected option active after clearing a multiple search', async ({ page }) => {
            await page.evaluate(() => {
                $.setProperty('#select', 'multiple', true);
                UI.SelectMenu.init($.findOne('#select'), {
                    closeOnSelect: false,
                    data: [
                        { value: 'a', text: 'Apple' },
                        { text: 'Other fruit', children: [
                            { value: '001', text: 'Banana' },
                            { value: 0, text: 'Date' },
                        ] },
                    ],
                }).show();
            });
            const search = page.getByRole('combobox');
            await search.fill('Ban');
            await search.press('Enter');
            await expect(search).toHaveValue('');
            await expect(page.getByRole('option')).toHaveText(['Apple', 'Banana', 'Date']);
            await expect(page.getByRole('option', { name: 'Banana' })).toHaveClass(/focus/);
            await search.press('ArrowDown');
            await search.press('Enter');
            await expect(page.getByRole('option', { name: 'Date' })).toHaveClass(/focus/);
            expect(await page.evaluate(() => $('#select').selectmenu('getValue'))).toEqual(['a', '001', 0]);

            await search.fill('App');
            await expect(page.getByRole('option', { name: 'Apple' })).toHaveClass(/focus/);
        });

        test('keeps an active multiple option in view after selection', async ({ page }) => {
            await page.evaluate(() => {
                $.setProperty('#select', 'multiple', true);
                UI.SelectMenu.init($.findOne('#select'), {
                    closeOnSelect: false,
                    data: Array.from({ length: 30 }, (_, value) => ({ value, text: `Fruit ${value}` })),
                }).show();
            });
            const search = page.getByRole('combobox');

            for (let index = 0; index < 20; index++) {
                await search.press('ArrowDown');
            }

            await search.press('Enter');
            const option = page.getByRole('option', { name: 'Fruit 20', exact: true });
            await expect(option).toHaveClass(/focus/);
            await expect.poll(() => option.evaluate((element) => {
                const option = element.getBoundingClientRect();
                const list = element.closest('.selectmenu-items').getBoundingClientRect();
                return option.top >= list.top - 1 && option.bottom <= list.bottom + 1;
            })).toBe(true);
        });

        test('tracks hover focus and resets it when results are replaced', async ({ page }) => {
            await page.evaluate(() => {
                const node = $.findOne('#select');
                $.setProperty(node, 'selectedIndex', -1);
                UI.SelectMenu.init(node);
            });
            await page.getByRole('combobox').press('ArrowDown');
            const search = page.getByRole('searchbox');
            const banana = page.getByRole('option', { name: 'Banana' });
            await banana.hover();
            await expect(search).toHaveAttribute('aria-activedescendant', await banana.getAttribute('id'));

            await search.press('ArrowUp');
            const apple = page.getByRole('option', { name: 'Apple' });
            await expect(search).toHaveAttribute('aria-activedescendant', await apple.getAttribute('id'));
            await expect(banana).not.toHaveClass(/focus/);

            await banana.hover();
            await search.fill('App');
            await expect(page.getByRole('option')).toHaveText(['Apple']);
            await expect(search).toHaveAttribute('aria-activedescendant', await apple.getAttribute('id'));
            await search.press('Enter');
            await expect(page.locator('#select')).toHaveValue('a');
        });

        test('closes on Escape and outside clicks', async ({ page }) => {
            await page.evaluate(() => UI.SelectMenu.init($.findOne('#select')));
            await page.getByRole('combobox').click();
            await page.getByRole('searchbox').press('Escape');
            await expect(page.getByRole('combobox')).toBeFocused();
            await page.getByRole('combobox').click();
            await page.locator('.selectmenu-menu').dispatchEvent('mousedown');
            await expect(page.locator('.selectmenu-menu')).toBeVisible();
            await page.locator('#outside').click();
            await expect(page.locator('.selectmenu-menu')).toHaveCount(0);
        });

        test('removes a multiple selection with Backspace and emits change', async ({ page }) => {
            await page.evaluate(() => {
                const node = $.findOne('#select');
                $.setProperty(node, 'multiple', true);
                const instance = UI.SelectMenu.init(node);
                instance.setValue(['a', 'b']);
                window.changes = 0;
                $.addEvent(node, 'change.ui.selectmenu', () => window.changes++);
            });
            await page.getByRole('combobox', { name: 'Fruit' }).press('Backspace');
            await expect(page.locator('#select')).toHaveValues(['a']);
            await expect(page.getByRole('combobox')).toHaveValue('Banana');
            expect(await page.evaluate(() => window.changes)).toBe(1);
        });

        test('uses a separate keyboard-operable clear button', async ({ page }) => {
            await page.evaluate(() => UI.SelectMenu.init($.findOne('#select'), { allowClear: true }));
            await expect(page.getByRole('combobox').getByRole('button')).toHaveCount(0);
            await page.getByRole('button', { name: 'Remove selection' }).press('Enter');
            await expect(page.getByRole('button', { name: 'Remove selection' })).toHaveCount(0);
            expect(await page.evaluate(() => $('#select').selectmenu('getValue'))).toBeNull();
        });
    });

    test.describe('data option', () => {
        for (const multiple of [false, true]) {
            test(`retains unselected native values with configured data (multiple=${multiple})`, async ({ page }) => {
                await page.evaluate((multiple) => {
                    $.setProperty('#select', { multiple, selectedIndex: -1 });
                    UI.SelectMenu.init($.findOne('#select'), { data: { x: 'Extra' } });
                }, multiple);
                expect(await page.evaluate(() => $('#select').selectmenu('getValue'))).toEqual(multiple ? [] : null);
                await page.evaluate(() => $('#select').selectmenu('setValue', 'b'));
                await expect(page.locator('.selectmenu-selection')).toHaveText('Banana');
                expect(await page.evaluate(() => $('#select').selectmenu('getValue'))).toEqual(multiple ? ['b'] : 'b');
                await page.getByRole('combobox').click();
                await expect(page.getByRole('option')).toHaveText(['Extra']);
                await expect(page.locator('#select option')).toHaveCount(3);
            });
        }

        test('supports object maps, nested groups, disabled groups, and immutable caller data', async ({ page }) => {
            expect(await page.evaluate(() => {
                const child = Object.freeze({ text: 'Grouped', value: 'g' });
                const data = Object.freeze([Object.freeze({ text: 'Group', disabled: true, children: Object.freeze([child]) })]);
                UI.SelectMenu.init($.findOne('#select'), { data }).show();
                return Object.hasOwn(child, 'element');
            })).toBe(false);
            await expect(page.getByRole('group', { name: 'Group' })).toBeVisible();
            await expect(page.getByRole('option', { name: 'Grouped' })).toHaveAttribute('aria-disabled', 'true');
        });
    });

    test.describe('matching and sorting', () => {
        test('normalizes accents and case in both labels and search terms', async ({ page }) => {
            await page.evaluate(() => UI.SelectMenu.init($.findOne('#select'), {
                data: { plain: 'Cafe', accented: 'Café', other: 'Tea' },
            }).show());

            for (const term of ['cafe', 'CAFÉ', 'cafe\u0301']) {
                await page.getByRole('searchbox').fill(term);
                await expect(page.getByRole('option')).toHaveText(['Cafe', 'Café']);
            }
        });

        test('treats regular expression characters as literal search text', async ({ page }) => {
            await page.evaluate(() => UI.SelectMenu.init($.findOne('#select'), {
                data: { literal: 'Fruit (fresh)', other: 'Fruit basket' },
            }).show());
            await page.getByRole('searchbox').fill('(');
            await expect(page.getByRole('option')).toHaveText('Fruit (fresh)');
        });

        test('orders prefix matches first, then sorts equally placed matches alphabetically', async ({ page }) => {
            await page.evaluate(() => UI.SelectMenu.init($.findOne('#select'), {
                data: { bread: 'Banana bread', cabana: 'Cabana', banana: 'Banana' },
            }).show());
            await page.getByRole('searchbox').fill('ban');
            await expect(page.getByRole('option')).toHaveText(['Banana', 'Banana bread', 'Cabana']);
        });

        test('uses the same accent normalization for matching and sort position', async ({ page }) => {
            await page.evaluate(() => UI.SelectMenu.init($.findOne('#select'), {
                data: { suffix: 'Le café', prefix: 'Cafeteria', accented: 'Café noir' },
            }).show());
            await page.getByRole('searchbox').fill('CAFÉ');
            await expect(page.getByRole('option')).toHaveText(['Café noir', 'Cafeteria', 'Le café']);
        });
    });

    test.describe('minSearch option', () => {
        test('waits for the minimum search length before filtering single-select results', async ({ page }) => {
            await page.evaluate(() => UI.SelectMenu.init($.findOne('#select'), {
                minSearch: 2,
                data: { one: 'Café', two: 'Tea' },
            }).show());
            await expect(page.getByRole('option')).toHaveCount(0);
            await page.getByRole('searchbox').fill('cafe');
            await expect(page.getByRole('option')).toHaveText('Café');
            await page.getByRole('searchbox').fill('missing');
            await expect(page.getByRole('status')).toHaveText('No results');
        });

        test('hides the multiple menu until the minimum search length is met', async ({ page }) => {
            await page.evaluate(() => {
                const node = $.findOne('#select');
                $.setProperty(node, 'multiple', true);
                UI.SelectMenu.init(node, { minSearch: 2 }).show();
            });
            await expect(page.locator('.selectmenu-menu')).toBeHidden();
            await page.getByRole('combobox').fill('ba');
            await expect(page.getByRole('option')).toHaveText('Banana');
            await page.getByRole('combobox').fill('b');
            await expect(page.locator('.selectmenu-menu')).toBeHidden();
        });

        for (const multiple of [false, true]) {
            test(`keeps expanded state aligned with menu visibility (multiple=${multiple})`, async ({ page }) => {
                await page.evaluate((multiple) => {
                    $.setProperty('#select', 'multiple', multiple);
                    UI.SelectMenu.init($.findOne('#select'), { minSearch: 2 });
                }, multiple);
                const control = page.getByRole('combobox');
                await control.click();
                await expect(control).toHaveAttribute('aria-expanded', String(!multiple));
                await expect(page.locator('.selectmenu-menu')).toBeVisible({ visible: !multiple });
                const search = page.getByRole(multiple ? 'combobox' : 'searchbox');
                await search.fill('ap');
                await expect(control).toHaveAttribute('aria-expanded', 'true');
                await expect(page.locator('.selectmenu-menu')).toBeVisible();
                await search.fill('a');
                await expect(control).toHaveAttribute('aria-expanded', String(!multiple));
                await expect(page.locator('.selectmenu-menu')).toBeVisible({ visible: !multiple });
                await page.evaluate(() => $('#select').selectmenu('hide'));
                await expect(control).toHaveAttribute('aria-expanded', 'false');
            });
        }
    });

    test.describe('closeOnSelect option', () => {
        test('keeps searching and updates selected states after selection', async ({ page }) => {
            await page.evaluate(() => UI.SelectMenu.init($.findOne('#select'), { closeOnSelect: false }).show());
            await page.getByRole('option', { name: 'Banana' }).click();
            await expect(page.getByRole('option', { name: 'Banana' })).toHaveAttribute('aria-selected', 'true');
            await expect(page.getByRole('searchbox')).toBeFocused();
        });
    });

    test.describe('maxSelections option', () => {
        test('announces the limit and permits another choice after a removal', async ({ page }) => {
            await page.evaluate(() => {
                const node = $.findOne('#select');
                $.setProperty(node, 'multiple', true);
                const instance = UI.SelectMenu.init(node, { maxSelections: 1, closeOnSelect: false });
                instance.setValue('a');
                instance.show();
            });
            await expect(page.getByRole('status')).toHaveText('Selection limit reached.');
            await page.getByRole('button', { name: 'Remove selection' }).press('Enter');
            await page.getByRole('combobox').press('ArrowDown');
            await page.getByRole('option', { name: 'Banana' }).click();
            await expect(page.locator('#select')).toHaveValues(['b']);
            await expect(page.getByRole('status')).toHaveText('Selection limit reached.');
        });
    });

    test.describe('rendering and sanitization', () => {
        test('allows rendering directly into the destination without exposing internal data', async ({ page }) => {
            await page.evaluate(() => UI.SelectMenu.init($.findOne('#select'), {
                renderSelection: (item, element) => {
                    $.setText(element, item.text);
                    item.text = 'Changed by renderer';
                    return element;
                },
            }));
            await expect(page.getByRole('combobox')).toHaveText('Apple');
            expect(await page.evaluate(() => $('#select').selectmenu('data').text)).toBe('Apple');
        });

        test('accepts a returned element and sanitizes string output', async ({ page }) => {
            await page.evaluate(() => {
                UI.SelectMenu.init($.findOne('#select'), {
                    renderSelection: (item) => {
                        const span = $.create('span');
                        $.setText(span, `Chosen ${item.text}`);
                        return span;
                    },
                    renderResult: (item) => `<strong>${item.text}</strong><img src="x" onerror="window.unsafe = true">`,
                }).show();
            });
            await expect(page.getByRole('combobox')).toHaveText('Chosen Apple');
            await expect(page.locator('.selectmenu-items [onerror]')).toHaveCount(0);
            await expect(page.getByRole('option', { name: 'Apple' }).locator('strong')).toHaveText('Apple');
        });

        for (const multiple of [false, true]) {
            for (const grouped of [false, true]) {
                test(`allows disposal from result renderers (multiple=${multiple}, grouped=${grouped})`, async ({ page }) => {
                    await page.evaluate(({ multiple, grouped }) => {
                        $.setProperty('#select', 'multiple', multiple);
                        const instance = UI.SelectMenu.init($.findOne('#select'), {
                            data: grouped ? [{ text: 'Group', children: [{ value: 'a', text: 'Apple' }] }] : null,
                            renderResult(item) {
                                this.dispose();
                                return item.text;
                            },
                        });
                        instance.show();
                    }, { multiple, grouped });
                    expect(await page.evaluate(() => $.hasData('#select', 'selectmenu'))).toBe(false);
                    await expect(page.locator('.selectmenu-container, .selectmenu-menu')).toHaveCount(0);
                    await expect(page.locator('#select')).not.toHaveClass(/visually-hidden/);
                });
            }

            test(`allows disposal from selection renderers (multiple=${multiple})`, async ({ page }) => {
                await page.evaluate((multiple) => {
                    $.setProperty('#select', 'multiple', multiple);
                    const instance = UI.SelectMenu.init($.findOne('#select'), {
                        renderSelection(item) {
                            if (item.value === 'b') {
                                this.dispose();
                            }
                            return item.text;
                        },
                    });
                    instance.setValue('b');
                }, multiple);
                expect(await page.evaluate(() => $.hasData('#select', 'selectmenu'))).toBe(false);
                await expect(page.locator('.selectmenu-container, .selectmenu-menu')).toHaveCount(0);
                await expect(page.locator('#select')).not.toHaveClass(/visually-hidden/);
            });
        }
    });
});
