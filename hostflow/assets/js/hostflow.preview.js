/*
 * HostFlow: preview ao vivo do construtor.
 *
 * Desenha o formulário como o usuário o verá e mostra o host resultante. Espelha, só para exibição,
 * as regras de Submission::visibility() e PayloadBuilder::build(). Nada daqui é enviado ou gravado:
 * os controles não têm "name" e a validação definitiva continua no servidor.
 */
(function () {
	'use strict';

	var PLACEHOLDER = /\{([a-z][a-z0-9_]{0,31})(?:\.([a-zA-Z0-9_]{1,64}))?\}/g;

	function has(arr, v) {
		return (arr || []).indexOf(v) !== -1;
	}

	function el(tag, cls, text) {
		var node = document.createElement(tag);

		if (cls) {
			node.className = cls;
		}

		if (text !== undefined) {
			node.textContent = text;
		}

		return node;
	}

	function keyOf(field, i) {
		return field.id || '#' + i;
	}

	function isMulti(field, cfg) {
		return field.tipo === 'multiselect' || (has(cfg.multi_capable, field.tipo) && !!field.multiplo);
	}

	/* [[valor, rótulo, attrs], ...] ou null quando o preview não conhece a lista. */
	function optionsOf(field, cfg) {
		if (has(cfg.option_types, field.tipo)) {
			if (field.lista) {
				var list = cfg.lists.filter(function (l) {
					return l.id === field.lista;
				})[0];

				return list ? list.itens : [];
			}

			return (field.opcoes || []).map(function (o) {
				return [o.valor, o.rotulo || o.valor, {}];
			});
		}

		if (has(cfg.allowed_types, field.tipo) && (field.permitidos || []).length) {
			return field.permitidos.map(function (name) {
				return [name, name, {}];
			});
		}

		return null;
	}

	function attrOf(field, value, attr, cfg) {
		var opt = (optionsOf(field, cfg) || []).filter(function (o) {
			return o[0] === value;
		})[0];

		return (opt && opt[2] && Object.prototype.hasOwnProperty.call(opt[2], attr)) ? String(opt[2][attr]) : '';
	}

	/* Valor atual de um campo: o digitado no preview ou o valor padrão. */
	function valueOf(field, key, values, cfg) {
		var raw = (key in values) ? values[key] : (field.valor_padrao || '');

		if (field.tipo === 'checkbox') {
			return raw === '1' ? '1' : '0';
		}

		var opts = optionsOf(field, cfg);
		var list = (Array.isArray(raw) ? raw : [raw]).map(function (v) {
			return String(v).trim();
		}).filter(function (v) {
			return v !== '' && (opts === null || opts.some(function (o) {
				return o[0] === v;
			}));
		});

		return isMulti(field, cfg) ? list : (list[0] || '');
	}

	function conditionMet(cond, lookup) {
		if (!cond || !cond.regras || !cond.regras.length) {
			return true;
		}

		var results = cond.regras.map(function (rule) {
			var hit = lookup(rule.campo).some(function (v) {
				return has(rule.valores, v);
			});

			return rule.operador === 'diferente' ? !hit : hit;
		});

		return cond.logica === 'ou' ? has(results, true) : !has(results, false);
	}

	function asList(v) {
		return (v === null || v === undefined) ? [] : (Array.isArray(v) ? v : [v]);
	}

	/* {chave: valor}, com null para campos ocultos. */
	function resolveValues(def, values, cfg) {
		var byKey = Object.create(null), visible = Object.create(null), out = Object.create(null);

		def.campos.forEach(function (f, i) {
			byKey[keyOf(f, i)] = f;
		});

		function isVisible(key, stack) {
			if (key in visible) {
				return visible[key];
			}

			if (!byKey[key] || has(stack, key)) {
				return false;
			}

			var next = stack.concat([key]);

			visible[key] = conditionMet(byKey[key].quando, function (ref) {
				return isVisible(ref, next) ? asList(valueOf(byKey[ref], ref, values, cfg)) : [];
			});

			return visible[key];
		}

		Object.keys(byKey).forEach(function (key) {
			out[key] = isVisible(key, []) ? valueOf(byKey[key], key, values, cfg) : null;
		});

		return out;
	}

	/* Resultado: {itens: [{alvo, modo, prefixo, valor}], pendentes: n} */
	function buildResult(def, resolved, cfg) {
		var items = [], pending = 0, byId = Object.create(null);

		def.campos.forEach(function (f) {
			if (f.id) {
				byId[f.id] = f;
			}
		});

		function resolve(template, selfId, selfValue) {
			var failed = false;
			var text = String(template || '').replace(PLACEHOLDER, function (m, ref, attr) {
				var v = (selfId && ref === selfId) ? selfValue : asList(resolved[ref])[0];

				if (v && attr) {
					v = byId[ref] ? attrOf(byId[ref], v, attr, cfg) : '';
				}

				if (!v) {
					failed = true;

					return '';
				}

				return v;
			});

			return failed ? null : text;
		}

		function isList(target) {
			return target === 'groups[]' || target === 'templates[]' || target.indexOf('tag:') === 0;
		}

		function apply(map, value) {
			var target = map.alvo || '';

			if (!target || value === '') {
				return;
			}

			if (value === null) {
				pending++;

				return;
			}

			items = items.filter(function (it) {
				if (isList(target)) {
					return !(it.alvo === target && it.valor === value && it.modo === map.modo
						&& it.prefixo === map.prefixo);
				}

				// proxy e grupo de proxies se excluem; os demais alvos guardam só o último valor.
				return it.alvo !== target
					&& !(target === 'proxy' && it.alvo === 'proxy_group')
					&& !(target === 'proxy_group' && it.alvo === 'proxy');
			});
			items.push({alvo: target, modo: map.modo, prefixo: map.prefixo, valor: value});
		}

		def.campos.forEach(function (field, i) {
			var list = asList(resolved[keyOf(field, i)]).filter(function (v) {
				return v !== '';
			});
			var maps = field.mapeamento || [];

			if (field.tipo === 'tag_value' && !maps.length && field.tag) {
				maps = [{alvo: 'tag:' + field.tag, padrao: ''}];
			}

			maps.forEach(function (map) {
				(isList(map.alvo || '') ? list : list.slice(0, 1)).forEach(function (v) {
					apply(map, map.padrao ? resolve(map.padrao, field.id, v) : v);
				});
			});
		});

		(def.valores_fixos || []).forEach(function (fixed) {
			if (conditionMet(fixed.quando, function (ref) { return asList(resolved[ref]); })) {
				apply(fixed, resolve(fixed.valor, null, null));
			}
		});

		return {itens: items, pendentes: pending};
	}

	function fieldWarning(field, value) {
		if (Array.isArray(value) || !value) {
			return '';
		}

		// Só IPv4; IPv6 fica para o servidor.
		if (field.tipo === 'ip' && value.indexOf(':') === -1
				&& !/^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/.test(value)) {
			return 'Endereço IP inválido.';
		}

		if (field.regex) {
			try {
				if (!new RegExp(field.regex, 'u').test(value)) {
					return 'Formato inválido. ' + (field.ajuda || '');
				}
			}
			catch (e) {
				// Sintaxe só do PCRE: quem decide é o servidor.
			}
		}

		return '';
	}

	function groupLabel(target) {
		if (target.indexOf('host.') === 0) { return 'Host'; }
		if (target.indexOf('interface.') === 0) { return 'Interface'; }
		if (target.indexOf('tag:') === 0) { return 'Tags'; }
		if (target.indexOf('macro:') === 0) { return 'Macros'; }
		if (target.indexOf('inventory.') === 0) { return 'Inventário'; }
		if (target === 'groups[]') { return 'Grupos de hosts'; }
		if (target === 'templates[]') { return 'Templates'; }
		if (target === 'proxy' || target === 'proxy_group') { return 'Monitorado por'; }

		return 'Operação';
	}

	function itemLabel(it, cfg) {
		var m = /^(tag:|macro:|inventory\.)(.*)$/.exec(it.alvo);

		if (m) {
			return m[2];
		}

		if (it.alvo === 'groups[]') {
			return it.modo === 'substituir_prefixo' ? 'substitui ' + (it.prefixo || '') : 'adiciona';
		}

		if (it.alvo === 'templates[]') {
			return it.modo || 'vincular';
		}

		return String(cfg.targets[it.alvo] || it.alvo).replace(/^(Host|Interface): /, '').replace(/ \(.*\)$/, '');
	}

	/* opts: {cfg, getDef(), onEdit(index)} */
	function create(root, opts) {
		var cfg = opts.cfg, values = Object.create(null), view = 'form', timer = null, rows = [];

		var tabs = el('div', 'hf-p-tabs');
		var body = el('div', 'hf-p-body');
		var tabEls = {};

		[['form', 'Formulário'], ['result', 'Host resultante']].forEach(function (t) {
			var b = el('button', 'hf-p-tab', t[1]);

			b.type = 'button';
			b.addEventListener('click', function () {
				view = t[0];
				refresh();
			});
			tabEls[t[0]] = b;
			tabs.appendChild(b);
		});

		var reset = el('button', 'hf-p-reset', 'Limpar teste');

		reset.type = 'button';
		reset.title = 'Apaga os valores digitados no preview';
		reset.addEventListener('click', function () {
			values = Object.create(null);
			refresh();
		});
		tabs.appendChild(reset);
		root.appendChild(tabs);
		root.appendChild(body);

		function control(field, key) {
			var current = valueOf(field, key, values, cfg);
			var options = optionsOf(field, cfg);
			var node;

			function set(v) {
				values[key] = v;
				update();
			}

			function check(label, checked, onChange) {
				var wrap = el('label', 'hf-p-check');
				var box = el('input');

				box.type = 'checkbox';
				box.checked = checked;
				box.addEventListener('change', function () {
					onChange(box.checked);
				});
				wrap.appendChild(box);
				wrap.appendChild(document.createTextNode(' ' + label));

				return wrap;
			}

			if (field.tipo === 'checkbox') {
				node = check('', current === '1', function (on) {
					set(on ? '1' : '0');
				});
				node.firstChild.setAttribute('aria-label', field.rotulo || field.id || '');

				return node;
			}

			if (options && !options.length) {
				return el('div', 'hf-p-empty', 'Nenhuma opção cadastrada.');
			}

			if (options && isMulti(field, cfg)) {
				node = el('div', 'hf-p-checklist');
				options.forEach(function (o) {
					node.appendChild(check(o[1], has(current, o[0]), function (on) {
						var list = valueOf(field, key, values, cfg).filter(function (v) {
							return v !== o[0];
						});

						set(on ? list.concat([o[0]]) : list);
					}));
				});

				return node;
			}

			if (options) {
				node = el('select');
				[['', '— selecione —']].concat(options).forEach(function (o) {
					var opt = el('option', '', o[1]);

					opt.value = o[0];
					opt.selected = o[0] === current;
					node.appendChild(opt);
				});
				node.addEventListener('change', function () {
					set(node.value);
				});
			}
			else {
				node = el(field.tipo === 'textarea' ? 'textarea' : 'input');

				if (field.tipo !== 'textarea') {
					node.type = 'text';
				}

				node.value = Array.isArray(current) ? current.join(', ') : current;

				if (field.tipo === 'ip') {
					node.placeholder = '192.0.2.10';
				}
				else if (field.tipo.indexOf('zbx_') === 0) {
					node.placeholder = field.tipo === 'zbx_hostgroup' && field.prefixo
						? 'simule um grupo: ' + field.prefixo + '…'
						: 'simule um valor (a lista real vem do Zabbix)';
				}

				node.addEventListener('input', function () {
					set(isMulti(field, cfg) ? node.value.split(',') : node.value);
				});
			}

			node.setAttribute('aria-label', field.rotulo || field.id || '');

			return node;
		}

		function renderForm(def) {
			var paper = el('div', 'hf-p-paper');

			paper.appendChild(el('div', 'hf-p-title', def.nome || 'Formulário sem nome'));

			if (def.descricao) {
				paper.appendChild(el('div', 'hf-p-desc', def.descricao));
			}

			if (def.ativo === false) {
				paper.appendChild(el('div', 'hf-p-note', 'Inativo: os usuários não veem este formulário.'));
			}

			if (def.tipo !== 'create') {
				paper.appendChild(el('div', 'hf-p-note',
					'No uso real, os demais campos aparecem depois de escolher o host, já preenchidos com os valores atuais.'));
			}

			rows = def.campos.map(function (field, i) {
				var row = el('div', 'hf-p-field');
				var label = el('button', 'hf-p-label' + (field.obrigatorio ? ' hf-p-req' : ''),
					field.rotulo || '(sem rótulo)');
				var warn = el('div', 'hf-field-error');

				label.type = 'button';
				label.title = 'Editar este campo';
				label.addEventListener('click', function () {
					opts.onEdit(i);
				});

				row.appendChild(label);
				row.appendChild(control(field, keyOf(field, i)));

				if (field.ajuda) {
					row.appendChild(el('div', 'hf-p-hint', field.ajuda));
				}

				row.appendChild(warn);
				paper.appendChild(row);

				return {field: field, key: keyOf(field, i), row: row, warn: warn};
			});

			var just = el('div', 'hf-p-field');
			var area = el('textarea');

			area.disabled = true;
			area.rows = 2;
			just.appendChild(el('div', 'hf-p-label hf-p-req', 'Justificativa'));
			just.appendChild(area);
			paper.appendChild(just);

			var send = el('button', 'btn', 'Enviar solicitação');

			send.type = 'button';
			send.disabled = true;
			paper.appendChild(send);

			body.appendChild(paper);
			body.appendChild(el('div', 'hf-p-foot'));
		}

		function renderResult(def, resolved) {
			var result = buildResult(def, resolved, cfg);
			var groups = [], byLabel = Object.create(null);

			result.itens.forEach(function (it) {
				var label = groupLabel(it.alvo);

				if (!byLabel[label]) {
					byLabel[label] = [];
					groups.push(label);
				}

				byLabel[label].push(it);
			});

			body.appendChild(el('div', 'hf-p-hint',
				'Calculado com os valores que você preencheu na aba Formulário.'));

			if (!groups.length) {
				body.appendChild(el('div', 'hf-p-empty', 'Nada mapeado ainda. Preencha o formulário de teste.'));
			}

			groups.forEach(function (label) {
				var box = el('div', 'hf-p-group');

				box.appendChild(el('div', 'hf-p-group-title', label));
				byLabel[label].forEach(function (it) {
					var line = el('div', 'hf-p-line');

					line.appendChild(el('span', 'hf-p-key', itemLabel(it, cfg)));
					line.appendChild(el('span', 'hf-p-val hf-mono', it.valor));
					box.appendChild(line);
				});
				body.appendChild(box);
			});

			if (result.pendentes) {
				body.appendChild(el('div', 'hf-p-note', result.pendentes
					+ (result.pendentes === 1 ? ' item ignorado' : ' itens ignorados')
					+ ' por enquanto: o padrão usa um campo ou atributo vazio.'));
			}
		}

		/* Atualiza visibilidade e avisos sem recriar os controles (mantém o foco de quem digita no preview). */
		function update() {
			var resolved = resolveValues(opts.getDef(), values, cfg);
			var hidden = 0;

			rows.forEach(function (r) {
				var value = resolved[r.key];

				r.row.classList.toggle('hf-hidden', value === null);
				r.warn.textContent = fieldWarning(r.field, value);
				hidden += value === null ? 1 : 0;
			});

			var foot = body.querySelector('.hf-p-foot');

			if (foot) {
				foot.textContent = hidden
					? hidden + (hidden === 1 ? ' campo oculto' : ' campos ocultos') + ' por condição.'
					: '';
			}
		}

		function refresh() {
			var def = opts.getDef();
			var scroll = body.scrollTop;

			clearTimeout(timer);
			rows = [];
			body.textContent = '';

			Object.keys(tabEls).forEach(function (k) {
				tabEls[k].classList.toggle('hf-on', k === view);
				tabEls[k].setAttribute('aria-pressed', k === view ? 'true' : 'false');
			});

			if (view === 'form') {
				renderForm(def);
				update();
			}
			else {
				renderResult(def, resolveValues(def, values, cfg));
			}

			body.scrollTop = scroll;
		}

		return {
			refresh: refresh,
			schedule: function () {
				clearTimeout(timer);
				timer = setTimeout(refresh, 120);
			}
		};
	}

	window.HostFlowPreview = {create: create, resolveValues: resolveValues, buildResult: buildResult};
})();
