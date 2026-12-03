/*
 * HostFlow: construtor visual de formulários.
 *
 * Mantém a definição em memória (state), redesenha a coluna de edição em mudanças estruturais e
 * atualiza o preview (hostflow.preview.js) a cada alteração. Ao salvar, serializa tudo no campo oculto "definition". A aba JSON edita a mesma definição.
 * Toda validação definitiva acontece no servidor (FormSchema).
 */
(function () {
	'use strict';

	var root, main, layout, cfg, state, preview, tab = 'visual', jsonText = '', baseline = '';

	// Estado só da tela: fica fora da definição para não ser gravado no JSON.
	var opened = new WeakSet();   // campos e valores fixos expandidos
	var autoId = new WeakSet();   // itens cujo ID ainda acompanha o rótulo
	var closedSections = {};
	var drag = null;

	/* ------------------------------------------------------------ helpers */

	function h(tag, props) {
		var el = document.createElement(tag);
		var children = Array.prototype.slice.call(arguments, 2);

		props = props || {};

		Object.keys(props).forEach(function (key) {
			var v = props[key];

			if (v === undefined || v === null) {
				return;
			}

			if (key === 'class') {
				el.className = v;
			}
			else if (key === 'text') {
				el.textContent = v;
			}
			else if (key === 'on') {
				Object.keys(v).forEach(function (ev) {
					el.addEventListener(ev, v[ev]);
				});
			}
			else if (key === 'value') {
				el.value = v;
			}
			else if (key === 'checked' || key === 'disabled' || key === 'selected') {
				el[key] = !!v;
			}
			else {
				el.setAttribute(key, v);
			}
		});

		append(el, children);

		return el;
	}

	function append(el, children) {
		children.forEach(function (child) {
			if (child === null || child === undefined || child === false) {
				return;
			}

			if (Array.isArray(child)) {
				append(el, child);
			}
			else {
				el.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
			}
		});
	}

	function textInput(value, onInput, attrs) {
		return h('input', Object.assign({type: 'text', value: value || '', on: {input: function (e) {
			onInput(e.target.value);
		}}}, attrs || {}));
	}

	function textArea(value, onInput, attrs) {
		return h('textarea', Object.assign({value: value || '', rows: 4, on: {input: function (e) {
			onInput(e.target.value);
		}}}, attrs || {}));
	}

	function checkbox(checked, onChange, label) {
		return h('label', {class: 'hf-b-check'},
			h('input', {type: 'checkbox', checked: checked, on: {change: function (e) {
				onChange(e.target.checked);
			}}}),
			' ' + label
		);
	}

	/* options: [[value, label], ...] */
	function select(value, options, onChange, attrs) {
		var el = h('select', Object.assign({on: {change: function (e) {
			onChange(e.target.value);
		}}}, attrs || {}));

		options.forEach(function (opt) {
			el.appendChild(h('option', {value: opt[0], text: opt[1], selected: String(opt[0]) === String(value)}));
		});

		return el;
	}

	function prop(label, control, hint, cls) {
		return h('div', {class: 'hf-b-prop' + (cls ? ' ' + cls : '')},
			h('label', {class: 'hf-b-label', text: label}),
			control,
			hint ? h('div', {class: 'hf-b-hint', text: hint}) : null
		);
	}

	function button(text, onClick, cls, title) {
		return h('button', {type: 'button', class: cls || 'btn-alt', text: text, title: title || null,
			on: {click: function (e) {
				e.preventDefault();
				onClick();
			}}
		});
	}

	function entries(obj) {
		return Object.keys(obj).map(function (k) {
			return [k, obj[k]];
		});
	}

	function inArray(v, arr) {
		return arr.indexOf(v) !== -1;
	}

	function move(arr, i, delta) {
		var j = i + delta;

		if (j < 0 || j >= arr.length) {
			return;
		}

		var tmp = arr[i];
		arr[i] = arr[j];
		arr[j] = tmp;
	}

	/* ------------------------------------------------------------ conversões */

	function optionsToText(opcoes) {
		return (opcoes || []).map(function (o) {
			return (o.rotulo && o.rotulo !== o.valor) ? o.valor + ' | ' + o.rotulo : o.valor;
		}).join('\n');
	}

	function textToOptions(text) {
		return text.split(/\r?\n/).map(function (line) {
			var parts = line.split('|');
			var valor = (parts[0] || '').trim();
			var rotulo = parts.slice(1).join('|').trim();

			return {valor: valor, rotulo: rotulo || valor};
		}).filter(function (o) {
			return o.valor !== '';
		});
	}

	function linesToList(text) {
		return text.split(/\r?\n/).map(function (s) {
			return s.trim();
		}).filter(Boolean);
	}

	function splitTarget(alvo) {
		alvo = alvo || '';

		var prefixes = Object.keys(cfg.target_prefixes);

		for (var i = 0; i < prefixes.length; i++) {
			if (alvo.indexOf(prefixes[i]) === 0) {
				return {base: prefixes[i], name: alvo.substring(prefixes[i].length)};
			}
		}

		return {base: alvo, name: ''};
	}

	/* ------------------------------------------------------------ editores reutilizáveis */

	/* Alvo do mapeamento: alvo fixo, ou prefixo + nome (tag:, macro:, inventory.). */
	function targetEditor(map) {
		var t = splitTarget(map.alvo);
		var opts = [['', '— alvo —']];

		entries(cfg.targets).forEach(function (e) {
			opts.push([e[0], e[0] + '  ·  ' + e[1]]);
		});

		entries(cfg.target_prefixes).forEach(function (e) {
			opts.push([e[0], e[0] + '<nome>  ·  ' + e[1]]);
		});

		var wrap = h('div', {class: 'hf-b-target'});

		wrap.appendChild(select(t.base, opts, function (v) {
			map.alvo = (v in cfg.target_prefixes) ? v + (splitTarget(map.alvo).base === v ? t.name : '') : v;

			if (v !== 'groups[]' && v !== 'templates[]') {
				delete map.modo;
				delete map.prefixo;
			}

			render();
		}, {class: 'hf-b-target-base'}));

		if (t.base in cfg.target_prefixes) {
			if (t.base === 'inventory.' && cfg.inventory_fields.length) {
				wrap.appendChild(select(t.name, [['', '— campo —']].concat(cfg.inventory_fields.map(function (f) {
					return [f, f];
				})), function (v) {
					map.alvo = t.base + v;
				}));
			}
			else {
				wrap.appendChild(textInput(t.name, function (v) {
					map.alvo = t.base + v;
				}, {placeholder: t.base === 'macro:' ? '{$NOME}' : 'NOME', class: 'hf-b-target-name'}));
			}
		}

		return wrap;
	}

	function modeEditor(map) {
		var base = splitTarget(map.alvo).base;

		if (base === 'groups[]') {
			return h('div', {class: 'hf-b-mode'},
				select(map.modo || 'adicionar', cfg.group_modes.map(function (m) {
					return [m, m === 'adicionar' ? 'adicionar ao host' : 'substituir grupos com prefixo'];
				}), function (v) {
					map.modo = v;
					render();
				}),
				(map.modo === 'substituir_prefixo')
					? textInput(map.prefixo, function (v) {
						map.prefixo = v;
					}, {placeholder: 'Sites/'})
					: null
			);
		}

		if (base === 'templates[]') {
			return h('div', {class: 'hf-b-mode'},
				select(map.modo || 'vincular', cfg.template_modes.map(function (m) {
					return [m, m];
				}), function (v) {
					map.modo = v;
				})
			);
		}

		return null;
	}

	/*
	 * Condição: {logica: "e"|"ou", regras: [{campo, operador: "igual"|"diferente", valores: [...]}]}.
	 * Aceita o formato antigo {campo, igual} e converte.
	 */
	function normalizeCondition(cond) {
		if (!cond || typeof cond !== 'object') {
			return null;
		}

		if ('campo' in cond) {
			return cond.campo ? {logica: 'e', regras: [{campo: cond.campo, operador: 'igual',
				valores: [String(cond.igual || '')]}]} : null;
		}

		if (!Array.isArray(cond.regras) || !cond.regras.length) {
			return null;
		}

		cond.logica = cond.logica === 'ou' ? 'ou' : 'e';
		cond.regras.forEach(function (r) {
			r.operador = r.operador === 'diferente' ? 'diferente' : 'igual';
			r.valores = Array.isArray(r.valores) ? r.valores : [];
		});

		return cond;
	}

	/* Valores possíveis do campo referenciado, quando ele tem lista fechada. */
	function knownValues(fieldId) {
		var f = state.campos.filter(function (c) {
			return c.id === fieldId;
		})[0];

		if (!f) {
			return null;
		}

		if (f.tipo === 'checkbox') {
			return [['1', 'marcado'], ['0', 'desmarcado']];
		}

		if (!inArray(f.tipo, cfg.option_types)) {
			return null;
		}

		if (f.lista) {
			var list = cfg.lists.filter(function (l) {
				return l.id === f.lista;
			})[0];

			return list ? list.itens : null;
		}

		return (f.opcoes || []).map(function (o) {
			return [o.valor, o.rotulo || o.valor];
		});
	}

	function valuesEditor(rule) {
		var known = rule.campo ? knownValues(rule.campo) : null;

		if (known && known.length) {
			var box = h('div', {class: 'hf-b-vals'});

			known.forEach(function (opt) {
				box.appendChild(checkbox(inArray(opt[0], rule.valores), function (on) {
					rule.valores = rule.valores.filter(function (v) {
						return v !== opt[0];
					});

					if (on) {
						rule.valores.push(opt[0]);
					}
				}, opt[1]));
			});

			return box;
		}

		return textInput(rule.valores.join(', '), function (v) {
			rule.valores = v.split(',').map(function (s) {
				return s.trim();
			}).filter(Boolean);
		}, {placeholder: 'valor1, valor2', class: 'hf-b-vals-text'});
	}

	function conditionEditor(owner, selfId) {
		var cond = normalizeCondition(owner.quando);
		owner.quando = cond;

		var fieldOpts = [['', '— campo —']].concat(state.campos.filter(function (f) {
			return f.id && f.id !== selfId;
		}).map(function (f) {
			return [f.id, f.id + (f.rotulo ? ' (' + f.rotulo + ')' : '')];
		}));

		function newRule() {
			return {campo: '', operador: 'igual', valores: []};
		}

		if (!cond) {
			return h('div', {class: 'hf-b-cond'},
				h('span', {class: 'hf-b-muted', text: 'Sempre '}),
				button('+ condição', function () {
					owner.quando = {logica: 'e', regras: [newRule()]};
					render();
				})
			);
		}

		var rows = cond.regras.map(function (rule, k) {
			return h('div', {class: 'hf-b-rule'},
				(k === 0)
					? h('span', {class: 'hf-b-rule-logic', text: 'Se'})
					: select(cond.logica, [['e', 'E'], ['ou', 'OU']], function (v) {
						cond.logica = v;
						render();
					}, {class: 'hf-b-rule-logic', title: 'Vale para todas as regras desta condição'}),
				select(rule.campo, fieldOpts, function (v) {
					rule.campo = v;
					rule.valores = [];
					render();
				}),
				select(rule.operador, [['igual', 'for igual a'], ['diferente', 'for diferente de']], function (v) {
					rule.operador = v;
				}),
				valuesEditor(rule),
				button('✕', function () {
					cond.regras.splice(k, 1);

					if (!cond.regras.length) {
						owner.quando = null;
					}

					render();
				}, 'hf-b-icon hf-b-danger', 'Remover regra')
			);
		});

		return h('div', {class: 'hf-b-cond hf-b-cond-rules'},
			rows,
			h('div', {class: 'hf-b-cond-foot'},
				button('+ regra', function () {
					cond.regras.push(newRule());
					render();
				}),
				(cond.regras.length > 1)
					? h('span', {class: 'hf-b-hint', text: cond.logica === 'ou'
						? 'OU: basta uma regra ser verdadeira.'
						: 'E: todas as regras precisam ser verdadeiras.'})
					: h('span', {class: 'hf-b-hint', text: 'Marque vários valores para "qualquer um destes".'})
			)
		);
	}

	/* ------------------------------------------------------------ ids e verificação rápida */

	function slug(text, sep, max) {
		return String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
			.replace(/[^a-z0-9]+/g, sep).replace(/^[^a-z]+/, '').slice(0, max).replace(/[^a-z0-9]+$/, '');
	}

	function uniqueId(base, self) {
		var id = base, n = 2;

		function taken() {
			return state.campos.some(function (f) {
				return f !== self && f.id === id;
			});
		}

		while (id && taken()) {
			id = base.slice(0, 28) + '_' + n++;
		}

		return id;
	}

	/* Problemas óbvios, para avisar antes de salvar. A validação completa é do servidor (FormSchema). */
	function mapIssues(map, template) {
		var issues = [], m, t = splitTarget(map.alvo), re = /\{([a-z][a-z0-9_]{0,31})(?:\.[a-zA-Z0-9_]+)?\}/g;

		function exists(id) {
			return state.campos.some(function (f) {
				return f.id === id;
			});
		}

		if (!map.alvo || ((t.base in cfg.target_prefixes) && !t.name)) {
			issues.push('alvo do mapeamento incompleto');
		}

		while ((m = re.exec(template || '')) !== null) {
			if (!exists(m[1])) {
				issues.push('o campo {' + m[1] + '} não existe');
			}
		}

		if (map.modo === 'substituir_prefixo' && !map.prefixo) {
			issues.push('informe o prefixo dos grupos');
		}

		return issues;
	}

	function conditionIssues(cond) {
		return (cond ? cond.regras : []).some(function (r) {
			return !r.campo || !r.valores.length;
		}) ? ['condição incompleta'] : [];
	}

	function fieldIssues(field) {
		var issues = [];

		if (!field.rotulo) {
			issues.push('falta o rótulo');
		}

		if (!/^[a-z][a-z0-9_]{0,31}$/.test(field.id || '')) {
			issues.push('ID vazio ou inválido');
		}
		else if (state.campos.some(function (f) { return f !== field && f.id === field.id; })) {
			issues.push('ID repetido');
		}

		if (inArray(field.tipo, cfg.option_types) && !field.lista && !(field.opcoes || []).length) {
			issues.push('sem opções');
		}

		if (field.tipo === 'tag_value' && !field.tag) {
			issues.push('falta o nome da tag');
		}

		field.mapeamento.forEach(function (map) {
			issues = issues.concat(mapIssues(map, map.padrao));
		});

		return issues.concat(conditionIssues(field.quando));
	}

	function fixedIssues(fixed) {
		return (fixed.valor ? [] : ['falta o valor']).concat(mapIssues(fixed, fixed.valor),
			conditionIssues(fixed.quando));
	}

	function conditionText(cond) {
		if (!cond) {
			return '';
		}

		return 'se ' + cond.regras.map(function (r) {
			return (r.campo || '?') + (r.operador === 'diferente' ? ' ≠ ' : ' = ') + (r.valores.join(' / ') || '?');
		}).join(cond.logica === 'ou' ? ' ou ' : ' e ');
	}

	/* ------------------------------------------------------------ caixas recolhíveis */

	function stop(e) {
		e.stopPropagation();
	}

	function chip(text, cls, title) {
		return h('span', {class: 'hf-b-chip' + (cls ? ' ' + cls : ''), text: text, title: title || text});
	}

	function chevron(isOpen, label, onClick) {
		return h('button', {type: 'button', class: 'hf-b-chevron' + (isOpen ? ' hf-open' : ''),
			'aria-expanded': isOpen ? 'true' : 'false', 'aria-label': (isOpen ? 'Recolher ' : 'Expandir ') + label,
			title: isOpen ? 'Recolher' : 'Expandir', on: {click: function (e) {
				e.stopPropagation();
				onClick();
			}}});
	}

	function section(key, title, count, actions, body) {
		var isOpen = !closedSections[key];

		function toggle() {
			closedSections[key] = isOpen;
			render();
		}

		return h('section', {class: 'hf-b-section', 'data-section': key},
			h('div', {class: 'hf-b-section-head', on: {click: toggle}},
				chevron(isOpen, title, toggle),
				h('h4', {text: title}),
				count !== null ? chip(String(count)) : null,
				h('span', {class: 'hf-b-spacer'}),
				isOpen ? h('span', {class: 'hf-b-actions', on: {click: stop}}, actions) : null
			),
			isOpen ? h('div', {class: 'hf-b-section-body'}, body()) : null
		);
	}

	function setAll(list, isOpen) {
		list.forEach(function (item) {
			opened[isOpen ? 'add' : 'delete'](item);
		});
		render();
	}

	function expandActions(list) {
		return list.length > 1 ? [
			button('Expandir tudo', function () { setAll(list, true); }, 'hf-b-link'),
			button('Recolher tudo', function () { setAll(list, false); }, 'hf-b-link')
		] : null;
	}

	function clearDrop() {
		main.querySelectorAll('.hf-b-drop-after, .hf-b-drop-before').forEach(function (el) {
			el.classList.remove('hf-b-drop-after', 'hf-b-drop-before');
		});
	}

	/*
	 * Cartão de campo ou valor fixo: cabeçalho com resumo, arrastável, e corpo montado só quando expandido.
	 * opts: {list, i, name, summary(), issues(), duplicate(copy)?, body()}
	 */
	function card(item, opts) {
		var isOpen = opened.has(item), list = opts.list, i = opts.i, box;
		var head = h('div', {class: 'hf-b-summary'});
		var warn = h('span', {class: 'hf-b-warn'});

		function toggle() {
			opened[isOpen ? 'delete' : 'add'](item);
			render();
		}

		function refreshHead() {
			var issues = opts.issues();

			head.textContent = '';
			append(head, opts.summary());
			warn.hidden = !issues.length;
			warn.textContent = '! ' + issues.length;
			warn.title = issues.join('\n');
			box.classList.toggle('hf-b-has-issue', issues.length > 0);
		}

		function isAfter(e) {
			var r = box.getBoundingClientRect();

			return e.clientY > r.top + r.height / 2;
		}

		function accepts() {
			return drag && drag.list === list && drag.item !== item;
		}

		var handle = h('span', {class: 'hf-b-handle', title: 'Arraste para reordenar', 'aria-hidden': 'true',
			text: '⠿', on: {
				mousedown: function () { box.draggable = true; },
				mouseup: function () { box.draggable = false; },
				click: stop
			}});

		box = h('div', {class: 'hf-b-card' + (isOpen ? ' hf-open' : ''), on: {
			dragstart: function (e) {
				if (!box.draggable) {
					return;
				}

				drag = {list: list, item: item};
				e.dataTransfer.effectAllowed = 'move';
				e.dataTransfer.setData('text/plain', '');
				box.classList.add('hf-b-dragging');
			},
			dragend: function () {
				drag = null;
				box.draggable = false;
				box.classList.remove('hf-b-dragging');
				clearDrop();
			},
			dragover: function (e) {
				if (accepts()) {
					e.preventDefault();
					clearDrop();
					box.classList.add(isAfter(e) ? 'hf-b-drop-after' : 'hf-b-drop-before');
				}
			},
			drop: function (e) {
				if (!accepts()) {
					return;
				}

				e.preventDefault();

				var moved = drag.item, after = isAfter(e);

				drag = null;
				list.splice(list.indexOf(moved), 1);
				list.splice(list.indexOf(item) + (after ? 1 : 0), 0, moved);
				render();
			}
		}},
			h('div', {class: 'hf-b-card-head', on: {click: toggle}},
				handle,
				chevron(isOpen, opts.name, toggle),
				head,
				warn,
				h('span', {class: 'hf-b-actions', on: {click: stop}},
					button('↑', function () { move(list, i, -1); render(); }, 'hf-b-icon', 'Subir'),
					button('↓', function () { move(list, i, 1); render(); }, 'hf-b-icon', 'Descer'),
					button('⧉', function () {
						var copy = JSON.parse(JSON.stringify(item));

						if (opts.duplicate) {
							opts.duplicate(copy);
						}

						list.splice(i + 1, 0, copy);
						opened.add(copy);
						render();
					}, 'hf-b-icon', 'Duplicar'),
					button('✕', function () {
						if (window.confirm('Remover ' + opts.name + '?')) {
							list.splice(i, 1);
							render();
						}
					}, 'hf-b-icon hf-b-danger', 'Remover')
				)
			),
			isOpen ? h('div', {class: 'hf-b-card-body'}, opts.body()) : null
		);

		box.hfRefresh = refreshHead;

		return box;
	}

	function group(title, body) {
		return h('div', {class: 'hf-b-group'}, h('div', {class: 'hf-b-group-title', text: title}), body);
	}

	/* ------------------------------------------------------------ campo */

	function fieldCard(field, i) {
		return card(field, {
			list: state.campos,
			i: i,
			name: 'o campo "' + (field.rotulo || field.id || 'sem rótulo') + '"',
			issues: function () { return fieldIssues(field); },
			duplicate: function (copy) {
				copy.id = uniqueId((field.id || 'campo').slice(0, 28) + '_2', copy);
			},
			summary: function () {
				var targets = field.mapeamento.map(function (m) { return m.alvo; }).filter(Boolean);
				var list = cfg.lists.filter(function (l) { return l.id === field.lista; })[0];
				var count = (field.lista ? (list ? list.itens : []) : (field.opcoes || [])).length;

				return [
					h('strong', {class: field.obrigatorio ? 'hf-p-req' : '', text: field.rotulo || '(sem rótulo)'}),
					field.id ? h('span', {class: 'hf-b-id hf-mono', text: field.id}) : null,
					chip(cfg.field_types[field.tipo] || field.tipo, 'hf-b-chip-type'),
					inArray(field.tipo, cfg.option_types) ? chip(count + (count === 1 ? ' opção' : ' opções')) : null,
					field.quando ? chip('condicional', 'hf-b-chip-cond', conditionText(field.quando)) : null,
					targets.length ? chip('→ ' + targets.join(', '), 'hf-b-chip-map') : null
				];
			},
			body: function () { return fieldBody(field); }
		});
	}

	function fieldBody(field) {
		var type = field.tipo;
		var isText = inArray(type, cfg.text_types);
		var isOption = inArray(type, cfg.option_types);
		var isAllowed = inArray(type, cfg.allowed_types);
		var isMultiCap = inArray(type, cfg.multi_capable);

		var listOpts = [['', '— opções próprias —']].concat(cfg.lists.map(function (l) {
			return [l.id, l.nome + ' (' + l.id + ')'];
		}));

		var idInput = textInput(field.id, function (v) {
			field.id = v;
			autoId.delete(field);
		}, {placeholder: 'ex.: site', class: 'hf-mono'});

		var labelInput = textInput(field.rotulo, function (v) {
			field.rotulo = v;

			if (autoId.has(field)) {
				field.id = uniqueId(slug(v, '_', 32), field);
				idInput.value = field.id;
			}
		}, {'data-hf-focus': '1'});

		// Depois de sair do rótulo o ID fica estável: outros campos já podem referenciá-lo.
		labelInput.addEventListener('change', function () {
			autoId.delete(field);
		});

		return [
			h('div', {class: 'hf-b-row'},
				prop('Rótulo', labelInput, null, 'hf-b-grow'),
				prop('ID', idInput, 'Usado em padrões: {id}'),
				prop('Tipo', select(type, entries(cfg.field_types), function (v) {
					field.tipo = v;

					if (v === 'zbx_host' && !field.mapeamento.length) {
						field.mapeamento.push({alvo: 'hostid', padrao: ''});
					}

					if (v === 'tag_value' && !field.tag) {
						field.tag = '';
					}

					render();
				}))
			),
			h('div', {class: 'hf-b-row'},
				prop('Ajuda', textInput(field.ajuda, function (v) { field.ajuda = v; },
					{placeholder: 'texto exibido abaixo do campo'}), null, 'hf-b-grow'),
				(type !== 'zbx_host')
					? prop('Valor padrão', textInput(field.valor_padrao, function (v) { field.valor_padrao = v; }))
					: null
			),
			h('div', {class: 'hf-b-row'},
				checkbox(field.obrigatorio, function (v) { field.obrigatorio = v; }, 'Obrigatório'),
				isMultiCap ? checkbox(field.multiplo, function (v) { field.multiplo = v; }, 'Permitir vários valores') : null
			),
			isText ? h('div', {class: 'hf-b-row'},
				prop('Regex (opcional)', textInput(field.regex, function (v) { field.regex = v; },
					{placeholder: '^SW-[A-Z0-9_-]+$', class: 'hf-mono'}), 'Sem delimitadores. Aplicada no servidor.', 'hf-b-grow')
			) : null,
			(type === 'tag_value') ? h('div', {class: 'hf-b-row'},
				prop('Nome da tag', textInput(field.tag, function (v) { field.tag = v; }, {placeholder: 'ex.: ambiente'}),
					'Sem mapeamento explícito, o valor vai para tag:<nome>.')
			) : null,
			isOption ? group('Opções', h('div', {class: 'hf-b-row'},
				prop('Lista compartilhada', select(field.lista || '', listOpts, function (v) {
					field.lista = v;
					render();
				}), 'Listas permitem usar atributos: {' + (field.id || 'campo') + '.atributo}'),
				!field.lista ? prop('Opções próprias', textArea(optionsToText(field.opcoes), function (v) {
					field.opcoes = textToOptions(v);
				}, {class: 'hf-mono', rows: 5, placeholder: 'VALOR | Rótulo'}), 'Uma por linha: VALOR | Rótulo', 'hf-b-grow') : null
			)) : null,
			(type === 'zbx_hostgroup') ? h('div', {class: 'hf-b-row'},
				prop('Prefixo dos grupos', textInput(field.prefixo, function (v) { field.prefixo = v; },
					{placeholder: 'ex.: Sites/'}), 'Só grupos com este prefixo, que o usuário enxerga.', 'hf-b-grow')
			) : null,
			isAllowed ? h('div', {class: 'hf-b-row'},
				prop('Permitidos', textArea((field.permitidos || []).join('\n'), function (v) {
					field.permitidos = linesToList(v);
				}, {class: 'hf-mono', rows: 4}),
				'Um nome por linha. Recomendado: usuários comuns podem não enxergar templates/proxies.'
					+ (type === 'zbx_proxy' || type === 'zbx_proxy_group' ? ' Vazio = todos.' : ''), 'hf-b-grow'),
				(type === 'zbx_template') ? prop('ou grupo de templates', textInput(field.grupo_templates, function (v) {
					field.grupo_templates = v;
				}, {placeholder: 'Templates/Network devices'}), 'Usado se "Permitidos" estiver vazio.') : null
			) : null,
			group('Exibir quando', conditionEditor(field, field.id)),
			group('Mapeamento: em que atributo(s) do host este valor vira', mappingRows(field))
		];
	}

	function mappingRows(field) {
		return [
			field.mapeamento.length ? null : h('div', {class: 'hf-b-hint hf-b-section-hint',
				text: 'Sem mapeamento: o valor só aparece no resumo da solicitação.'}),
			field.mapeamento.map(function (map, j) {
				return h('div', {class: 'hf-b-map'},
					targetEditor(map),
					textInput(map.padrao, function (v) { map.padrao = v; },
						{placeholder: 'padrão (vazio = o próprio valor)', class: 'hf-mono hf-b-map-value',
							'aria-label': 'Padrão'}),
					modeEditor(map),
					button('✕', function () {
						field.mapeamento.splice(j, 1);
						render();
					}, 'hf-b-icon hf-b-danger', 'Remover mapeamento')
				);
			}),
			button('+ mapeamento', function () {
				field.mapeamento.push({alvo: '', padrao: ''});
				render();
			})
		];
	}

	/* ------------------------------------------------------------ valores fixos */

	function fixedCard(fixed, j) {
		return card(fixed, {
			list: state.valores_fixos,
			i: j,
			name: 'o valor fixo "' + (fixed.alvo || 'sem alvo') + '"',
			issues: function () { return fixedIssues(fixed); },
			summary: function () {
				return [
					h('strong', {text: fixed.alvo || '(sem alvo)'}),
					h('span', {class: 'hf-mono', text: '= ' + (fixed.valor || '—')}),
					fixed.quando ? chip(conditionText(fixed.quando), 'hf-b-chip-cond') : null
				];
			},
			body: function () {
				return [
					h('div', {class: 'hf-b-map'},
						targetEditor(fixed),
						textInput(fixed.valor, function (v) { fixed.valor = v; },
							{placeholder: 'ex.: producao ou {site}', class: 'hf-mono hf-b-map-value',
								'aria-label': 'Valor'}),
						modeEditor(fixed)
					),
					group('Aplicar quando', conditionEditor(fixed, null))
				];
			}
		});
	}

	/* ------------------------------------------------------------ tela */

	function ensureHostField() {
		if (state.tipo === 'create') {
			return;
		}

		var has = state.campos.some(function (f) {
			return f.tipo === 'zbx_host';
		});

		if (!has) {
			state.campos.unshift({
				id: 'host', rotulo: 'Host', tipo: 'zbx_host', obrigatorio: true, ajuda: '',
				quando: null, mapeamento: [{alvo: 'hostid', padrao: ''}]
			});
		}
	}

	function metaBody() {
		var idInput = textInput(state.id, function (v) {
			state.id = v;
			autoId.delete(state);
		}, {placeholder: 'novo-switch', class: 'hf-mono'});

		return [
			h('div', {class: 'hf-b-row'},
				prop('Nome', textInput(state.nome, function (v) {
					state.nome = v;

					if (autoId.has(state)) {
						state.id = slug(v, '-', 64);
						idInput.value = state.id;
					}
				}), null, 'hf-b-grow'),
				prop('ID do formulário', idInput, 'Minúsculas, números, - e _'),
				prop('Tipo', select(state.tipo, entries(cfg.form_types), function (v) {
					state.tipo = v;
					ensureHostField();
					render();
				}))
			),
			h('div', {class: 'hf-b-row'},
				prop('Descrição', textInput(state.descricao, function (v) { state.descricao = v; }), null, 'hf-b-grow'),
				prop('Equipe responsável', textInput(state.equipe_responsavel, function (v) {
					state.equipe_responsavel = v;
				}, {placeholder: 'ex.: Equipe de redes'}), 'Destino do chamado.')
			),
			checkbox(state.ativo !== false, function (v) { state.ativo = v; }, 'Ativo (visível aos usuários)')
		];
	}

	function helpSection() {
		return h('details', {class: 'hf-b-help'},
			h('summary', {text: 'Como funcionam padrões e mapeamentos'}),
			h('ul', null,
				h('li', {text: 'Padrão vazio: o valor do campo vai direto para o alvo.'}),
				h('li', {text: 'Padrão com {campo}: monta o valor com outros campos. Ex.: Sites/{site.regiao}/{site}/{funcao}.'}),
				h('li', {text: '{campo.atributo} lê um atributo do item escolhido numa lista compartilhada.'}),
				h('li', {text: 'Se algum placeholder ficar vazio, aquele mapeamento é ignorado (nunca gera "A//B").'}),
				h('li', {text: 'Um campo pode ter vários mapeamentos: "Site" pode gerar o grupo e a tag site.'}),
				h('li', {text: 'Grupos: "substituir grupos com prefixo" troca só os grupos daquele ramo (movimentação).'}),
				h('li', {text: 'Em alteração, campos deixados vazios não mudam nada no host.'})
			)
		);
	}

	/* Adiciona já com o tipo escolhido, expandido e com o cursor no rótulo. */
	function addFieldControl() {
		return select('', [['', '+ Adicionar campo…']].concat(entries(cfg.field_types)), function (v) {
			if (!v) {
				return;
			}

			var field = {id: '', rotulo: '', tipo: v, obrigatorio: false, ajuda: '', valor_padrao: '',
				regex: '', quando: null, mapeamento: v === 'zbx_host' ? [{alvo: 'hostid', padrao: ''}] : []};

			state.campos.push(field);
			opened.add(field);
			autoId.add(field);
			render();
			focusCard('campos', state.campos.length - 1);
		}, {class: 'hf-b-add', 'aria-label': 'Adicionar campo'});
	}

	function focusCard(key, i) {
		var el = main.querySelectorAll('[data-section="' + key + '"] .hf-b-card')[i];

		if (!el) {
			return;
		}

		el.scrollIntoView({block: 'nearest'});
		el.classList.add('hf-b-flash');

		var input = el.querySelector('[data-hf-focus]') || el.querySelector('select, input');

		if (input) {
			input.focus({preventScroll: true});
		}
	}

	/* Redesenha a coluna de edição sem perder a rolagem nem o foco. */
	function render() {
		var focusable = 'input, select, textarea, button, summary';
		var active = main.contains(document.activeElement) ? document.activeElement : null;
		var index = active ? Array.prototype.indexOf.call(main.querySelectorAll(focusable), active) : -1;

		main.style.minHeight = main.offsetHeight + 'px';
		main.textContent = '';

		if (tab === 'json') {
			renderJson();
		}
		else {
			renderVisual();
		}

		root.querySelectorAll('[data-tab]').forEach(function (b) {
			var on = b.getAttribute('data-tab') === tab;

			b.classList.toggle('hf-on', on);
			b.setAttribute('aria-pressed', on ? 'true' : 'false');
		});

		main.style.minHeight = '';

		if (index !== -1) {
			var next = main.querySelectorAll(focusable)[index];

			if (next && next.tagName === active.tagName) {
				next.focus({preventScroll: true});
			}
		}

		changed();
	}

	function renderJson() {
		var error = h('div', {class: 'hf-field-error'});

		main.appendChild(h('div', {class: 'hf-b-hint', text: 'Edite ou cole uma definição. Ela passa pela mesma '
			+ 'validação do construtor ao salvar.'}));
		main.appendChild(h('textarea', {id: 'hf-b-json', class: 'hf-mono hf-b-json', value: jsonText, spellcheck: 'false',
			'aria-label': 'Definição em JSON', on: {input: function (e) {
				jsonText = e.target.value;

				try {
					loadState(JSON.parse(jsonText));
					error.textContent = '';
				}
				catch (err) {
					error.textContent = 'JSON inválido (o preview mostra a última versão válida): ' + err.message;
				}
			}}}));
		main.appendChild(error);
	}

	function renderVisual() {
		main.appendChild(section('meta', 'Dados do formulário', null, null, metaBody));

		main.appendChild(section('campos', 'Campos', state.campos.length, expandActions(state.campos), function () {
			return [
				state.campos.length ? null : h('div', {class: 'hf-b-hint hf-b-section-hint', text: 'Nenhum campo ainda.'}),
				state.campos.map(fieldCard),
				addFieldControl()
			];
		}));

		main.appendChild(section('fixos', 'Valores fixos', state.valores_fixos.length,
			expandActions(state.valores_fixos), function () {
				return [
					h('div', {class: 'hf-b-hint hf-b-section-hint', text: 'Aplicados sem perguntar ao usuário (ex.: proxy, '
						+ 'template ou tag sempre iguais). Aceitam {campo} e condição.'}),
					state.valores_fixos.map(fixedCard),
					button('+ valor fixo', function () {
						var fixed = {alvo: '', valor: ''};

						state.valores_fixos.push(fixed);
						opened.add(fixed);
						render();
						focusCard('fixos', state.valores_fixos.length - 1);
					})
				];
			}
		));

		main.appendChild(helpSection());
	}

	function isDirty() {
		if (tab === 'json') {
			// Com JSON válido, state acompanha o texto; inválido é sempre alteração pendente.
			try {
				JSON.parse(jsonText);
			}
			catch (e) {
				return true;
			}
		}

		return JSON.stringify(state) !== baseline;
	}

	/* Chamada a cada alteração: resumos dos cartões, preview e aviso de não salvo. */
	function changed() {
		main.querySelectorAll('.hf-b-card').forEach(function (el) {
			el.hfRefresh();
		});

		var issues = state.campos.filter(function (f) { return fieldIssues(f).length; }).length
			+ state.valores_fixos.filter(function (f) { return fixedIssues(f).length; }).length;
		var status = document.getElementById('hf-b-status');
		var dirty = isDirty();

		status.textContent = (dirty ? '● Alterações não salvas' : 'Sem alterações')
			+ (issues ? '  ·  ' + issues + (issues === 1 ? ' item a revisar' : ' itens a revisar') : '');
		status.classList.toggle('hf-b-dirty', dirty);
		preview.schedule();
	}

	function switchTab(next) {
		if (next === tab) {
			return;
		}

		if (next === 'json') {
			jsonText = JSON.stringify(state, null, 2);
			tab = 'json';
			render();

			return;
		}

		try {
			loadState(JSON.parse(jsonText));
			tab = 'visual';
			render();
		}
		catch (e) {
			window.alert('JSON inválido: ' + e.message);
		}
	}

	function isObject(v) {
		return !!v && typeof v === 'object' && !Array.isArray(v);
	}

	function loadState(def) {
		if (!isObject(def)) {
			throw new Error('a definição deve ser um objeto.');
		}

		def.campos = (Array.isArray(def.campos) ? def.campos : []).filter(isObject);
		def.valores_fixos = (Array.isArray(def.valores_fixos) ? def.valores_fixos : []).filter(isObject);

		def.campos.forEach(function (f) {
			f.tipo = typeof f.tipo === 'string' ? f.tipo : 'text';
			f.mapeamento = (Array.isArray(f.mapeamento) ? f.mapeamento : []).filter(isObject);
			f.quando = normalizeCondition(f.quando);

			['opcoes', 'permitidos'].forEach(function (k) {
				if (k in f && !Array.isArray(f[k])) {
					f[k] = [];
				}
			});
		});
		def.valores_fixos.forEach(function (f) {
			f.quando = normalizeCondition(f.quando);
		});
		state = def;
	}

	/* Preferência de tela; localStorage pode estar bloqueado. */
	function pref(value) {
		try {
			if (value === undefined) {
				return window.localStorage.getItem('hostflow.preview');
			}

			window.localStorage.setItem('hostflow.preview', value);
		}
		catch (e) {
			// sem persistência.
		}

		return null;
	}

	/* Cor de fundo do tema, para os painéis fixos não ficarem transparentes. */
	function themeBackground() {
		var el = root, color;

		while (el) {
			color = window.getComputedStyle(el).backgroundColor;

			if (color && color !== 'transparent' && !/,\s*0\)$/.test(color)) {
				return color;
			}

			el = el.parentElement;
		}

		return '#fff';
	}

	function editField(i) {
		switchTab('visual');

		if (tab !== 'visual') {
			return;
		}

		closedSections.campos = false;
		opened.add(state.campos[i]);
		render();
		focusCard('campos', i);
	}

	function buildShell(form) {
		var aside = h('aside', {class: 'hf-p', 'aria-label': 'Preview ao vivo'});
		var toggle = button('', function () {
			setPreview(layout.classList.contains('hf-no-preview'));
		}, 'btn-alt');

		function setPreview(show) {
			layout.classList.toggle('hf-no-preview', !show);
			toggle.textContent = show ? 'Ocultar preview' : 'Mostrar preview';
			toggle.setAttribute('aria-expanded', show ? 'true' : 'false');
			pref(show ? '1' : '0');
		}

		function tabButton(id, text) {
			var b = button(text, function () { switchTab(id); }, 'hf-p-tab');

			b.setAttribute('data-tab', id);

			return b;
		}

		form.style.setProperty('--hf-bg', themeBackground());
		main = h('div', {class: 'hf-b-main'});
		layout = h('div', {class: 'hf-b-layout'}, main, aside);
		root.textContent = '';
		append(root, [
			h('div', {class: 'hf-b-toolbar'}, tabButton('visual', 'Construtor visual'), tabButton('json', 'JSON'),
				h('span', {class: 'hf-b-spacer'}), toggle),
			layout
		]);
		form.querySelector('.hf-builder-actions').appendChild(
			h('span', {id: 'hf-b-status', class: 'hf-b-status', role: 'status'})
		);

		preview = window.HostFlowPreview.create(aside, {
			cfg: cfg,
			getDef: function () { return state; },
			onEdit: editField
		});
		setPreview(pref() !== '0');
	}

	function init() {
		root = document.getElementById('hf-builder');

		if (!root) {
			return;
		}

		var form = document.getElementById('hf-builder-form');
		var submitting = false;

		cfg = JSON.parse(root.getAttribute('data-config'));
		loadState(JSON.parse(root.getAttribute('data-definition')));

		var raw = root.getAttribute('data-raw');

		if (raw) {
			tab = 'json';
			jsonText = raw;
		}

		if (!state.id && !form.querySelector('[name="original_id"]').value) {
			autoId.add(state);
		}

		// Voltou com erro do servidor: o que está na tela ainda não foi salvo.
		baseline = document.querySelector('.hf-alert-bad') ? '' : JSON.stringify(state);

		// Formulário curto abre expandido; os demais, recolhidos para dar visão geral.
		if (state.campos.length <= 2) {
			state.campos.forEach(function (f) { opened.add(f); });
		}

		buildShell(form);

		main.addEventListener('input', changed);
		main.addEventListener('change', changed);

		// Enter num campo não deve salvar o formulário inteiro.
		root.addEventListener('keydown', function (e) {
			if (e.key === 'Enter' && e.target.tagName === 'INPUT') {
				e.preventDefault();
			}
		});

		document.addEventListener('keydown', function (e) {
			if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 's') {
				e.preventDefault();
				document.getElementById('hf-save').click();
			}
		});

		window.addEventListener('beforeunload', function (e) {
			if (!submitting && isDirty()) {
				e.preventDefault();
				e.returnValue = '';
			}
		});

		// Na aba JSON envia o texto como está: se for inválido, o servidor devolve o erro e preserva o texto.
		form.addEventListener('submit', function () {
			submitting = true;
			document.getElementById('hf-definition').value = (tab === 'json') ? jsonText : JSON.stringify(state);
		});

		render();
	}

	if (document.readyState === 'loading') {
		document.addEventListener('DOMContentLoaded', init);
	}
	else {
		init();
	}
})();
