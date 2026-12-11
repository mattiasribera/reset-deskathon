/* Reset Org Board — Deska community panel logic.
 *
 * The panel is self-contained: Deska's MCP sandbox does not allow network
 * hosts, so all state lives in deska.storage and other Deska agents reach the
 * board through the panel's MCP actions (panel.json "agent" block).
 */
'use strict';

(function () {
  var STORAGE_KEY = 'org-v2';
  var MAX_FEED = 100;

  // Mirrors the product's hive departments: the four active MVP departments use
  // the exact saveDepartment slugs (AGENTS.md), plus Dirección for GOD and the
  // four seeded departments that have no agents in the MVP.
  var DEPARTMENTS = [
    { id: 'direccion', name: 'Dirección', mission: 'GOD: dirección estratégica de la empresa digital.', color: '#f7b84f' },
    { id: 'inteligencia-de-mercado', name: 'Inteligencia de Mercado', mission: 'Investigar competidores nacionales e internacionales, tendencias y oportunidades.', color: '#4f8ef7' },
    { id: 'finanzas', name: 'Finanzas', mission: 'Precios, márgenes, presupuestos y flujo de caja: que el negocio sea rentable.', color: '#3ecf8e' },
    { id: 'produccion-creativa', name: 'Producción Creativa', mission: 'Marca, gráficos, renders 3D (Blender) y anuncios en video.', color: '#e86bf3' },
    { id: 'tecnologia', name: 'Tecnología', mission: 'Crear y mantener páginas web, tiendas, herramientas internas y automatizaciones.', color: '#5fd3d3' },
    { id: 'marketing-y-crecimiento', name: 'Marketing y Crecimiento', mission: 'Campañas, anuncios, redes sociales, SEO y experimentos. Sin agentes en el MVP.', color: '#f77f4f' },
    { id: 'operaciones-y-logistica', name: 'Operaciones y Logística', mission: 'Proveedores, inventario, compras y distribución. Sin agentes en el MVP.', color: '#8bd450' },
    { id: 'ventas-y-atencion-al-cliente', name: 'Ventas y Atención al Cliente', mission: 'Prospectos, WhatsApp, CRM y posventa. Sin agentes en el MVP.', color: '#d45f5f' },
    { id: 'auditoria-y-riesgo', name: 'Auditoría y Riesgo', mission: 'Revisar cada decisión, fuente y número antes de publicarlo. Sin agentes en el MVP.', color: '#9a93b8' }
  ];

  // The 23 contract identities of the constitution (reset/contratos/esquemas.mjs
  // IDENTIDADES v2, 2026-12-11): GOD, four jefes and their especialistas.
  var IDENTITIES = [
    { id: 'god', name: 'GOD', role: 'god', departmentId: 'direccion', isGod: true },
    { id: 'jefe-mercado', name: 'Jefe de Mercado', role: 'jefe', departmentId: 'inteligencia-de-mercado', isDirector: true },
    { id: 'investigador-mercado', name: 'Investigador de Mercado', role: 'especialista', departmentId: 'inteligencia-de-mercado' },
    { id: 'analista-consumidor', name: 'Analista de Consumidor', role: 'especialista', departmentId: 'inteligencia-de-mercado' },
    { id: 'analista-tendencias', name: 'Analista de Tendencias', role: 'especialista', departmentId: 'inteligencia-de-mercado' },
    { id: 'analista-resenas', name: 'Analista de Reseñas', role: 'especialista', departmentId: 'inteligencia-de-mercado' },
    { id: 'jefe-finanzas', name: 'Jefe de Finanzas', role: 'jefe', departmentId: 'finanzas', isDirector: true },
    { id: 'especialista-precios', name: 'Especialista en Precios', role: 'especialista', departmentId: 'finanzas' },
    { id: 'analista-costos', name: 'Analista de Costos', role: 'especialista', departmentId: 'finanzas' },
    { id: 'analista-presupuesto-publicitario', name: 'Analista de Presupuesto Publicitario', role: 'especialista', departmentId: 'finanzas' },
    { id: 'analista-escenarios', name: 'Analista de Escenarios', role: 'especialista', departmentId: 'finanzas' },
    { id: 'jefe-creatividad', name: 'Jefe de Creatividad', role: 'jefe', departmentId: 'produccion-creativa', isDirector: true },
    { id: 'productor-audiovisual', name: 'Productor Audiovisual', role: 'especialista', departmentId: 'produccion-creativa' },
    { id: 'guionista', name: 'Guionista', role: 'especialista', departmentId: 'produccion-creativa' },
    { id: 'copywriter', name: 'Copywriter', role: 'especialista', departmentId: 'produccion-creativa' },
    { id: 'director-arte', name: 'Director de Arte', role: 'especialista', departmentId: 'produccion-creativa' },
    { id: 'jefe-tecnologia', name: 'Jefe de Tecnología', role: 'jefe', departmentId: 'tecnologia', isDirector: true },
    { id: 'generador-landing', name: 'Generador de Landing', role: 'especialista', departmentId: 'tecnologia' },
    { id: 'arquitecto-web', name: 'Arquitecto Web', role: 'especialista', departmentId: 'tecnologia' },
    { id: 'redactor-web-seo', name: 'Redactor Web SEO', role: 'especialista', departmentId: 'tecnologia' },
    { id: 'especialista-integraciones', name: 'Especialista en Integraciones', role: 'especialista', departmentId: 'tecnologia' },
    { id: 'revisor-codigo', name: 'Revisor de Código', role: 'especialista', departmentId: 'tecnologia' },
    { id: 'qa-web', name: 'QA Web', role: 'especialista', departmentId: 'tecnologia' }
  ];

  var ACTS = ['request', 'inform', 'propose', 'query', 'agree', 'refuse', 'done'];
  var TASK_STATES = ['open', 'done', 'blocked'];

  function newId(prefix) {
    return prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  }

  function str(v) {
    return typeof v === 'string' ? v.trim() : '';
  }

  async function loadState() {
    var stored = await deska.storage.get(STORAGE_KEY);
    if (stored && Array.isArray(stored.departments) && stored.departments.length) return stored;
    var fresh = {
      revision: 0,
      departments: DEPARTMENTS.map(function (d) {
        return { id: d.id, name: d.name, mission: d.mission, color: d.color };
      }),
      agents: IDENTITIES.map(function (a) {
        return {
          id: a.id,
          name: a.name,
          role: a.role,
          provider: 'opencode',
          departmentId: a.departmentId,
          isGod: !!a.isGod,
          isDirector: !!a.isDirector
        };
      }),
      tasks: [],
      messages: []
    };
    await deska.storage.set(STORAGE_KEY, fresh);
    return fresh;
  }

  async function saveState(state) {
    state.revision = (state.revision || 0) + 1;
    if (state.messages.length > MAX_FEED) state.messages = state.messages.slice(-MAX_FEED);
    await deska.storage.set(STORAGE_KEY, state);
    return state.revision;
  }

  // ---- Mutations, shared by MCP actions and the local form ----

  function findDepartment(state, id) {
    for (var i = 0; i < state.departments.length; i++) {
      if (state.departments[i].id === id) return state.departments[i];
    }
    return null;
  }

  function registerAgent(state, input) {
    var name = str(input.name);
    var deptId = str(input.departmentId);
    if (!name) return { error: 'name is required' };
    if (!findDepartment(state, deptId)) return { error: 'unknown departmentId "' + deptId + '"' };
    var agent = {
      id: newId('agent'),
      name: name,
      role: str(input.role),
      provider: str(input.provider),
      departmentId: deptId
    };
    state.agents.push(agent);
    return { agent: agent };
  }

  function addTask(state, input) {
    var title = str(input.title);
    if (!title) return { error: 'title is required' };
    var task = {
      id: newId('task'),
      title: title,
      state: 'open',
      departmentId: str(input.departmentId),
      agentId: str(input.agentId),
      notes: str(input.notes),
      createdAt: Date.now()
    };
    state.tasks.push(task);
    return { task: task };
  }

  function updateTask(state, input) {
    var taskId = str(input.taskId);
    var task = null;
    for (var i = 0; i < state.tasks.length; i++) {
      if (state.tasks[i].id === taskId) { task = state.tasks[i]; break; }
    }
    if (!task) return { error: 'unknown taskId "' + taskId + '"' };
    var nextState = str(input.state);
    if (TASK_STATES.indexOf(nextState) === -1) {
      return { error: 'state must be one of: ' + TASK_STATES.join(', ') };
    }
    task.state = nextState;
    var note = str(input.note);
    if (note) task.note = note;
    task.updatedAt = Date.now();
    return { task: task };
  }

  function postMessage(state, input) {
    var from = str(input.from);
    var subject = str(input.subject);
    if (!from) return { error: 'from is required' };
    if (!subject) return { error: 'subject is required' };
    var act = str(input.act) || 'inform';
    if (ACTS.indexOf(act) === -1) {
      return { error: 'act must be one of: ' + ACTS.join(', ') };
    }
    var message = {
      id: newId('msg'),
      from: from,
      to: str(input.to),
      act: act,
      subject: subject,
      body: str(input.body),
      at: Date.now()
    };
    state.messages.push(message);
    return { message: message };
  }

  // ---- MCP action dispatch (registered before deska.ready()) ----

  deska.on('agent.action', async function (call) {
    var callId = call.callId;
    var action = call.action;
    var input = call.input || {};
    try {
      var state = await loadState();

      if (action === 'get_org_status') {
        var deptFilter = str(input.departmentId);
        var tasks = deptFilter
          ? state.tasks.filter(function (t) { return t.departmentId === deptFilter; })
          : state.tasks;
        await deska.agent.respond(callId, {
          revision: state.revision,
          departments: state.departments.map(function (d) {
            var agentCount = state.agents.filter(function (a) { return a.departmentId === d.id; }).length;
            var openTasks = state.tasks.filter(function (t) {
              return t.departmentId === d.id && t.state === 'open';
            }).length;
            return { id: d.id, name: d.name, agentCount: agentCount, openTasks: openTasks };
          }),
          agents: state.agents.map(function (a) {
            return { id: a.id, name: a.name, role: a.role || '', departmentId: a.departmentId || '' };
          }),
          tasks: tasks.slice(-50).map(function (t) {
            return { id: t.id, title: t.title, state: t.state, departmentId: t.departmentId || '', agentId: t.agentId || '' };
          }),
          messages: state.messages.slice(-50).map(function (m) {
            return { id: m.id, from: m.from, to: m.to || '', act: m.act, subject: m.subject, at: m.at };
          })
        });
        return;
      }

      if (action === 'list_messages') {
        var limit = Math.min(Math.max(Number(input.limit) || 20, 1), 100);
        await deska.agent.respond(callId, {
          messages: state.messages.slice(-limit).reverse().map(function (m) {
            return { id: m.id, from: m.from, to: m.to || '', act: m.act, subject: m.subject, body: m.body || '', at: m.at };
          })
        });
        return;
      }

      var result;
      if (action === 'register_agent') result = registerAgent(state, input);
      else if (action === 'add_task') result = addTask(state, input);
      else if (action === 'update_task') result = updateTask(state, input);
      else if (action === 'post_message') result = postMessage(state, input);
      else {
        await deska.agent.respond(callId, { ok: false, error: 'unknown action "' + action + '"' });
        return;
      }

      if (result.error) {
        await deska.agent.respond(callId, { ok: false, error: result.error });
        return;
      }
      var revision = await saveState(state);
      await render();
      await deska.agent.respond(callId, { ok: true, revision: revision });
    } catch (err) {
      await deska.agent.respond(callId, { ok: false, error: String((err && err.message) || err) });
    }
  });

  // ---- Rendering ----

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function deptName(state, id) {
    var d = findDepartment(state, id);
    return d ? d.name : id;
  }

  function agentName(state, id) {
    for (var i = 0; i < state.agents.length; i++) {
      if (state.agents[i].id === id) return state.agents[i].name;
    }
    return id;
  }

  function taskCard(state, t) {
    var meta = [esc(t.state)];
    if (t.departmentId) meta.push(esc(deptName(state, t.departmentId)));
    if (t.agentId) meta.push(esc(agentName(state, t.agentId)));
    return '<div class="card"><div class="title state-' + esc(t.state) + '">' + esc(t.title) + '</div>' +
      '<div class="meta">' + meta.join(' · ') + '</div></div>';
  }

  function messageCard(m) {
    var when = new Date(m.at).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' });
    var to = m.to ? ' → ' + esc(m.to) : '';
    return '<div class="card msg"><div class="title"><span class="act">' + esc(m.act) + '</span>' +
      esc(m.from) + to + ' · ' + esc(m.subject) + '</div>' +
      (m.body ? '<div class="meta">' + esc(m.body) + '</div>' : '') +
      '<div class="meta">' + when + '</div></div>';
  }

  async function render() {
    var state = await loadState();

    var revEl = document.getElementById('rev');
    if (revEl) revEl.textContent = 'rev ' + state.revision;

    var deptGrid = document.getElementById('departments');
    if (deptGrid) {
      deptGrid.innerHTML = state.departments.map(function (d) {
        var agents = state.agents.filter(function (a) { return a.departmentId === d.id; });
        var openTasks = state.tasks.filter(function (t) {
          return t.departmentId === d.id && t.state === 'open';
        }).length;
        var agentNames = agents.length
          ? agents.map(function (a) { return esc(a.name) + (a.isDirector ? ' ★' : ''); }).join(', ')
          : 'sin agentes';
        return '<div class="dept" style="--dept-color:' + esc(d.color) + '">' +
          '<div class="name">' + esc(d.name) + '</div>' +
          '<div class="mission">' + esc(d.mission) + '</div>' +
          '<div class="counts"><b>' + agents.length + '</b> agentes · <b>' + openTasks +
          '</b> tareas abiertas<br>' + agentNames + '</div></div>';
      }).join('');
    }

    var tasksEl = document.getElementById('tasks');
    if (tasksEl) {
      var open = state.tasks.filter(function (t) { return t.state !== 'done'; }).slice(-30).reverse();
      tasksEl.innerHTML = open.length
        ? open.map(function (t) { return taskCard(state, t); }).join('')
        : '<div class="empty">Sin tareas abiertas. Los agentes pueden crearlas con add_task.</div>';
    }

    var msgsEl = document.getElementById('messages');
    if (msgsEl) {
      var recent = state.messages.slice(-20).reverse();
      msgsEl.innerHTML = recent.length
        ? recent.map(messageCard).join('')
        : '<div class="empty">Sin mensajes todavía. Los agentes pueden publicarlos con post_message.</div>';
    }

    var sel = document.getElementById('task-dept');
    if (sel && sel.options.length <= 1) {
      state.departments.forEach(function (d) {
        var opt = document.createElement('option');
        opt.value = d.id;
        opt.textContent = d.name;
        sel.appendChild(opt);
      });
    }
  }

  var form = document.getElementById('add-task-form');
  if (form) {
    form.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      var titleEl = document.getElementById('task-title');
      var deptEl = document.getElementById('task-dept');
      var state = await loadState();
      var res = addTask(state, { title: titleEl.value, departmentId: deptEl.value });
      if (res.error) {
        titleEl.setCustomValidity(res.error);
        titleEl.reportValidity();
        return;
      }
      titleEl.setCustomValidity('');
      titleEl.value = '';
      await saveState(state);
      await render();
    });
  }

  (async function main() {
    await deska.ready();
    await render();
  })();
})();
