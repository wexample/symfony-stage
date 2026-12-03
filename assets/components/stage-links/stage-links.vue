<script>
import {
  stageGeometryFanTurns,
  stageGeometryHandlePoint,
  stageGeometryLabelPoint,
  stageGeometryLinkEnds,
  stageGeometryLength,
  stageGeometryLinkPath,
  stageGeometryMidPoint,
  stageGeometryPolyline,
  stageGeometryRoundedPath,
  stageGeometryStepPoints
} from '../../js/Helper/StageGeometry';
import { buildUniqueId } from '@wexample/js-helpers/Helper/Id';
import { promiseAllSettledWithin } from '@wexample/js-helpers/Helper/Promise';
import AgentToolError from '@wexample/symfony-loader/js/Class/AgentToolError';

const T = 'WexampleSymfonyStageBundle.components.stage-links.stage-links::';

// How long a level stretch of a link must be to hold its handle clear of the
// connectors at both its ends: the handle, and a connector's width each side.
const HANDLE_ROOM = 64;

// How long an agent's link waits for the page to draw it — the page saving
// it first —, before answering all the same.
const AGENT_LINKED_MS = 8000;

// The links between the items of a stage — a layer laid on it (its `layers`
// slot) —, drawn under the items in their coordinates: `v-model:links`, each
// `{ id, from, to }`, kept with the items in the stage's history, taken off
// with the items they join.
//
// An item may declare its ports (`ports`, `[{ id, side, y? }]`): where, down
// its left edge (`side: 'in'`) or its right one (`side: 'out'`), a link meets
// it — `y` said by the item, or measured by the stage where the item's markup
// marks the port (`data-stage-port="side:id"`). A link names the ports it joins (`fromPort`, `toPort`); one naming none
// meets the middle of the edge. A link may carry its own route (`points`,
// `[[x, y], …]`), a `label` drawn on it and a `kind` the page styles it by
// (`stage--link--<kind>`). Halfway along each link long enough
// (`handleMinLength`), a handle: its middle marked, and `removable`, a button
// there taking it off — the layer takes nothing off itself, it asks the page
// (`remove`, the link). The `link` slot lays the page's own markup there
// instead.
//
// `linkable`: a link drawn from one port to another — pressed on a way out
// — or in —, dragged, dropped on a way in — or out — of another item. The
// layer adds no link: it asks the page (`connect`, `{ from, fromPort, to,
// toPort }`). Dropped on no port, the link asks for what it would lead to
// (`connect-void`, `{ from, fromPort, side, x, y, left, top, over }`, `over`
// the link it was dropped on, if one). While it is drawn the page is told
// where it is (`draft`, the same with `overPort`, the port it would end on,
// and `over`; null once it is dropped): what it opens where the link would
// land — a block to be —, and folds while the link finds a port, is its own.
//
// `detachable`: a way in one link reaches gives that link up when pressed —
// its end taken off the port and drawn from where it leaves, as a link being
// drawn is. Dropped on another way in, it is joined there (`connect`, then
// `remove` the link it was); dropped elsewhere, taken off (`remove`); let go
// where it was, left as it is. A way in several links reach draws a new one.
export default {
  template: '#vue-template-wexample-symfony-stage-bundle-components-stage-links-stage-links',

  inject: ['stage'],

  emits: ['update:links', 'connect', 'connect-void', 'remove', 'draft'],

  props: {
    links: {
      type: Array,
      default: () => []
    },
    // How a link is drawn: a curve (`curve`), or square with rounded corners
    // (`step`), as a wiring diagram draws it.
    shape: {
      type: String,
      default: 'curve'
    },
    // How round a square link's corners are, in pixels (`step`).
    radius: {
      type: Number,
      default: 8
    },
    // How far apart, in pixels, the square links leaving one port — or
    // reaching one — turn (`step`, stageGeometryFanTurns); 0 lets them share.
    fanSpacing: {
      type: Number,
      default: 6
    },
    arrows: {
      type: Boolean,
      default: true
    },
    // A link's ends marked on the edges it leaves and reaches: a round
    // connector, half of it under the item.
    connectors: {
      type: Boolean,
      default: false
    },
    linkable: {
      type: Boolean,
      default: false
    },
    // A button on each link's handle taking it off, to a page that may.
    removable: {
      type: Boolean,
      default: false
    },
    // A link taken off its way in by its end (see above), to a page that may.
    detachable: {
      type: Boolean,
      default: false
    },
    // How long a link must be to hold its handle, in pixels.
    handleMinLength: {
      type: Number,
      default: 0
    }
  },

  data() {
    return {
      edges: this.copy(this.links),
      // The link being drawn from a port: where it leaves, where the pointer is.
      draft: null,
      // The port under the pointer, its connector ringed.
      litPort: null,
      // The link the one being drawn passes over.
      draftLink: null,
      // While a link is drawn, the port it would end on if dropped now.
      draftTarget: null,
      markerId: buildUniqueId('stage-arrow')
    };
  },

  computed: {
    byId() {
      return this.stage.byId;
    },

    readonly() {
      return this.stage.readonly;
    },

    // A link whose ends are not both on the stage is not drawn.
    // The link given up by its end, while it is drawn, is the draft alone.
    drawnLinks() {
      return this.edges.filter((link) => this.byId[link.from] && this.byId[link.to] && link.id !== this.draft?.detached?.id);
    },

    linkFans() {
      if (this.shape !== 'step' || !this.fanSpacing) {
        return new Map();
      }

      return stageGeometryFanTurns(
        this.drawnLinks
          .filter((link) => !link.points)
          .map((link) => {
            const [start, end] = this.linkEnds(link);

            return { id: link.id, start, end, from: this.byId[link.from], to: this.byId[link.to] };
          }),
        this.fanSpacing
      );
    },

    handledLinks() {
      return this.drawnLinks.filter((link) => stageGeometryLength(link.points ?? this.defaultLinkPoints(link)) >= this.handleMinLength);
    },

    // Every port declared, linked or not, where it stands on its item's edge.
    drawnPorts() {
      return this.stage.placed.flatMap((item) => (item.ports ?? []).map((port) => ({
        key: `${item.id}-${port.side}-${port.id}`,
        id: item.id,
        port: port.id,
        side: port.side,
        x: port.side === 'in' ? item.x : item.x + (item.width || 0),
        y: item.y + port.y
      })));
    }
  },

  watch: {
    // Changed by the page — not by a gesture moving items; a layer's gesture
    // — a link drawn — moves none, and the page may change the links under
    // it, to what it opens where the link would land.
    links(value) {
      if (!this.stage.gesture || this.stage.gesture.type === 'layer') {
        this.edges = this.copy(value);
      }
    }
  },

  created() {
    this.stage.registerLayer({
      name: 'links',
      getState: () => this.copy(this.edges),
      setState: (edges) => { this.edges = edges; },
      emitState: () => this.$emit('update:links', this.copy(this.edges)),
      // The links of an item taken off go with it.
      onRemoved: (ids) => { this.edges = this.edges.filter((link) => !ids.includes(link.from) && !ids.includes(link.to)); },
      // A route of its own no longer fits once an end has moved.
      onMoved: (ids) => this.forgetRoutes(ids),
      boxes: () => this.drawnLinks.flatMap((link) => link.points ?? []).map(([x, y]) => ({ x, y, width: 0, height: 0 }))
    });
  },

  beforeUnmount() {
    this.stage.unregisterLayer('links');
  },

  methods: {
    // What an agent reads and does (`stage-links.ai.yml`): the links by the
    // names of the items they join — an item's `title`, else its `label`,
    // else its id —, drawn and taken off as the user does, the page asked
    // the same (`connect`, `remove`); answered once the page has drawn them.
    getAgentState() {
      return { links: this.drawnLinks.length, ...(this.linkable && !this.readonly ? {} : { linkable: false }) };
    },

    getAgentActionElement(action, args) {
      const item = args?.from ? this.agentItem(args.from, false) : null;

      return item ? this.stage.$el.querySelector(`[data-stage-element="${CSS.escape(String(item.id))}"]`) : null;
    },

    getAgentActions() {
      return {
        links: () => ({
          links: this.drawnLinks.map((link) => ({
            from: this.agentName(this.byId[link.from]),
            port: link.fromPort ?? null,
            to: this.agentName(this.byId[link.to]),
            ...(link.toPort ? { toPort: link.toPort } : {})
          }))
        }),
        link: async ({ from, port = null, to, toPort = null }) => {
          this.agentLinkable();
          const source = this.agentItem(from);
          const target = this.agentItem(to);
          const fromPort = this.agentPort(source, 'out', port);
          const intoPort = this.agentPort(target, 'in', toPort);
          const named = { from: this.agentName(source), port: fromPort, to: this.agentName(target) };

          if (this.edges.some((link) => link.from === source.id && link.to === target.id && (link.fromPort ?? null) === fromPort)) {
            return { linked: named, already: true };
          }

          await this.agentAfterChange(() => this.$emit('connect', { from: source.id, fromPort, to: target.id, toPort: intoPort }));

          return { linked: named };
        },
        unlink: async ({ from, to, port = null }) => {
          if (!this.removable || this.readonly) {
            throw new AgentToolError('not_editable');
          }

          const source = this.agentItem(from);
          const target = this.agentItem(to);
          const link = this.edges.find((candidate) => candidate.from === source.id && candidate.to === target.id && (!port || candidate.fromPort === port));

          if (!link) {
            throw new AgentToolError('no_link', {
              from: this.agentName(source),
              to: this.agentName(target),
              next: this.edges.filter((candidate) => candidate.from === source.id).map((candidate) => this.agentName(this.byId[candidate.to])).filter(Boolean)
            });
          }

          await this.agentAfterChange(() => this.$emit('remove', link));

          return { unlinked: { from: this.agentName(source), port: link.fromPort ?? null, to: this.agentName(target) } };
        }
      };
    },

    agentName(item) {
      return item ? String(item.title ?? item.label ?? item.id) : null;
    },

    // An item by its name, or its id; none, or several of the name, said
    // with the names there are.
    agentItem(name, strict = true) {
      const wanted = String(name ?? '').trim();
      const items = Object.values(this.byId);
      const byId = items.find((item) => String(item.id) === wanted);
      const byName = items.filter((item) => this.agentName(item).toLowerCase() === wanted.toLowerCase());

      if (byId || byName.length === 1) {
        return byId ?? byName[0];
      }

      if (!strict) {
        return null;
      }

      if (byName.length > 1) {
        throw new AgentToolError('item_name_shared', { item: wanted, ids: byName.map((item) => item.id) });
      }

      throw new AgentToolError('unknown_item', { item: wanted, items: items.map((item) => this.agentName(item)) });
    },

    // One of an item's ports on a side, by its id: the one there is when
    // none is named; none such said with those it has. An item declaring
    // no port is joined at the middle of its edge (null).
    agentPort(item, side, port) {
      const ports = (item.ports ?? []).filter((candidate) => candidate.side === side).map((candidate) => candidate.id);

      if (!ports.length) {
        if (port) {
          throw new AgentToolError('unknown_port', { item: this.agentName(item), side, port, ports });
        }

        return null;
      }

      if (!port) {
        if (ports.length > 1 && side === 'out') {
          throw new AgentToolError('port_required', { item: this.agentName(item), ports });
        }

        return ports[0];
      }

      if (!ports.includes(port)) {
        throw new AgentToolError('unknown_port', { item: this.agentName(item), side, port, ports });
      }

      return port;
    },

    agentLinkable() {
      if (!this.linkable || this.readonly) {
        throw new AgentToolError('not_editable');
      }
    },

    // The page asked as the user asks it, the answer once it has drawn the
    // links again — saved, then handed back —, or after a while all the same.
    async agentAfterChange(ask) {
      let stop = () => {};
      const drawn = new Promise((resolve) => {
        stop = this.$watch('links', () => resolve(), { deep: true });
      });

      try {
        ask();
        await promiseAllSettledWithin([drawn], AGENT_LINKED_MS);
      } finally {
        stop();
      }
    },

    copy(value) {
      return JSON.parse(JSON.stringify(value ?? []));
    },

    t(key) {
      return this.trans(`${T}${key}`);
    },

    // Whether the links hold a handle: the page's, or the layer's own.
    hasHandles() {
      return Boolean(this.$slots.link) || this.canRemove();
    },

    canRemove() {
      return this.removable && !this.readonly;
    },

    removeLink(link) {
      this.$emit('remove', link);
    },

    lightClass(id) {
      return this.stage.lightClass(id);
    },

    // Both ends picked: the link is too.
    isLinkSelected(link) {
      return this.stage.selection.includes(link.from) && this.stage.selection.includes(link.to);
    },

    linkLabelPoint(link) {
      return stageGeometryLabelPoint(link.points ?? this.defaultLinkPoints(link));
    },

    // Where the page's handle stands: halfway along it, or on the stretch it
    // has alone when it shares an end with others.
    linkHandlePoint(link) {
      if (link.points) {
        return stageGeometryMidPoint(link.points);
      }

      return stageGeometryHandlePoint(this.defaultLinkPoints(link), this.linkFans.get(link.id)?.shared ?? null, HANDLE_ROOM);
    },

    defaultLinkPoints(link) {
      const from = this.byId[link.from];
      const to = this.byId[link.to];

      if (this.shape === 'step') {
        const fan = this.linkFans.get(link.id);

        return stageGeometryStepPoints(from, to, undefined, this.linkAnchors(link), fan?.turn ?? null, fan?.loop ?? 0);
      }

      return stageGeometryLinkEnds(from, to, this.linkAnchors(link)).map(({ x, y }) => [x, y]);
    },

    linkEnds(link) {
      return stageGeometryLinkEnds(this.byId[link.from], this.byId[link.to], this.linkAnchors(link));
    },

    linkAnchors(link) {
      return {
        from: this.portY(this.byId[link.from], 'out', link.fromPort),
        to: this.portY(this.byId[link.to], 'in', link.toPort)
      };
    },

    portY(item, side, id) {
      return id == null ? undefined : item.ports?.find((port) => port.side === side && port.id === id)?.y;
    },

    // A route of its own is followed while neither end has moved since it
    // was drawn; once one has, the link is drawn afresh between them.
    linkPath(link) {
      if (link.points && !this.movedSinceRouted(link)) {
        return stageGeometryPolyline(link.points);
      }

      return this.shape === 'step'
        ? stageGeometryRoundedPath(this.defaultLinkPoints(link), this.radius)
        : stageGeometryLinkPath(this.byId[link.from], this.byId[link.to], this.linkAnchors(link));
    },

    movedSinceRouted(link) {
      const gesture = this.stage.gesture;
      const moving = gesture?.type === 'move' && gesture.moved ? gesture.origins.map((origin) => origin.id) : [];

      return moving.includes(link.from) || moving.includes(link.to);
    },

    forgetRoutes(ids) {
      this.edges.forEach((link) => {
        if (link.points && (ids.includes(link.from) || ids.includes(link.to))) {
          delete link.points;
        }
      });
    },

    // --- Drawing a link from a port: a gesture of the stage's, ours to answer.

    onPortDown(event, port) {
      if (event.button !== 0 || this.readonly) {
        return;
      }

      const detached = this.detachedBy(port);

      if (detached) {
        this.detach(event, port, detached);

        return;
      }

      event.stopPropagation();
      this.draft = { from: port, x: port.x, y: port.y };
      this.$emit('draft', this.draftPayload(port, event));
      this.stage.startGesture(event, {
        type: 'layer',
        onMove: (moveEvent) => {
          const under = document.elementFromPoint(moveEvent.clientX, moveEvent.clientY);

          this.draft = { ...this.draft, ...this.stage.toWorld(moveEvent) };
          this.draftTarget = this.portTarget(port, under?.closest('[data-stage-grip]'))?.key ?? null;
          this.draftLink = under?.closest('[data-stage-link]')?.dataset.stageLink ?? null;
          this.$emit('draft', this.draftPayload(port, moveEvent));
        },
        onUp: (upEvent, gesture) => {
          const under = document.elementFromPoint(upEvent.clientX, upEvent.clientY);
          const targetEl = under?.closest('[data-stage-grip]');

          if (targetEl) {
            this.connectTo(port, targetEl);
          } else if (gesture.moved && !under?.closest('[data-stage-element]')) {
            this.connectVoid(port, upEvent);
          }

          this.draft = null;
          this.draftTarget = null;
          this.draftLink = null;
          this.$emit('draft', null);
        }
      });
    },

    // The link a way in gives up when pressed, `detachable`: the one alone
    // reaching it, with the port it leaves; none when the page may not, or
    // when several reach it.
    detachedBy(port) {
      if (!this.detachable || port.side !== 'in') {
        return null;
      }

      const reaching = this.drawnLinks.filter((link) => link.to === port.id && (link.toPort ?? null) === (port.port ?? null));
      const link = reaching.length === 1 ? reaching[0] : null;
      const source = link && this.drawnPorts.find((candidate) => candidate.side === 'out' && candidate.id === link.from && (candidate.port ?? null) === (link.fromPort ?? null));

      return source ? { link, source } : null;
    },

    // The link's end taken off its way in, drawn from where it leaves until
    // dropped: on another way in, joined there; elsewhere, taken off; where
    // it was, or never moved, left as it is.
    detach(event, port, { link, source }) {
      event.stopPropagation();
      this.draft = { from: source, ...this.stage.toWorld(event), detached: link };
      this.stage.startGesture(event, {
        type: 'layer',
        onMove: (moveEvent) => {
          const under = document.elementFromPoint(moveEvent.clientX, moveEvent.clientY);

          this.draft = { ...this.draft, ...this.stage.toWorld(moveEvent) };
          this.draftTarget = this.portTarget(source, under?.closest('[data-stage-grip]'))?.key ?? null;
        },
        onUp: (upEvent, gesture) => {
          const under = document.elementFromPoint(upEvent.clientX, upEvent.clientY);
          const target = this.portTarget(source, under?.closest('[data-stage-grip]'));

          this.draft = null;
          this.draftTarget = null;

          if (!gesture.moved || target?.key === port.key) {
            return;
          }

          if (target) {
            this.$emit('connect', { from: source.id, fromPort: source.port, to: target.id, toPort: target.port });
          }

          this.$emit('remove', link);
        }
      });
    },

    // Where the link being drawn stands: the port it leaves, the point it is
    // at, the port it would end on and the link it passes over, if any.
    draftPayload(port, event) {
      const target = this.draftTarget ? this.drawnPorts.find((candidate) => candidate.key === this.draftTarget) : null;

      return {
        from: port.id,
        fromPort: port.port,
        side: port.side,
        ...this.stage.toWorld(event),
        overPort: target ? { id: target.id, port: target.port, side: target.side } : null,
        over: this.draftLink
      };
    },

    connectVoid(port, event) {
      const rect = this.stage.$refs.root.getBoundingClientRect();

      this.$emit('connect-void', {
        from: port.id,
        fromPort: port.port,
        side: port.side,
        ...this.stage.toWorld(event),
        left: event.clientX - rect.left,
        top: event.clientY - rect.top,
        over: this.draftLink
      });
    },

    portTarget(port, targetEl) {
      const target = targetEl && this.drawnPorts.find((candidate) => candidate.key === targetEl.dataset.stageGrip);

      return target && target.side !== port.side && target.id !== port.id ? target : null;
    },

    isPortGrown(port) {
      return Boolean(this.draft) && (port.key === this.draft.from.key || port.key === this.draftTarget);
    },

    isPortLit(port) {
      if (this.draft) {
        return port.side !== this.draft.from.side && port.id !== this.draft.from.id;
      }

      return port.key === this.litPort;
    },

    // Out to in, whichever end it was drawn from: the page asked for the link.
    connectTo(port, targetEl) {
      const target = this.portTarget(port, targetEl);

      if (!target) {
        return;
      }

      const [from, to] = port.side === 'out' ? [port, target] : [target, port];

      this.$emit('connect', { from: from.id, fromPort: from.port, to: to.id, toPort: to.port });
    },

    draftPath() {
      const { from, x, y } = this.draft;
      const middle = Math.round((from.x + x) / 2);

      return stageGeometryRoundedPath([[from.x, from.y], [middle, from.y], [middle, y], [x, y]], this.radius);
    },

    // A link the page adds — a palette, a button —: undoable like any change.
    link(from, to) {
      if (from === to || this.edges.some((link) => link.from === from && link.to === to)) {
        return null;
      }

      const before = this.stage.state();
      const link = { id: buildUniqueId('stage-link'), from, to };

      this.edges.push(link);
      this.stage.commitLayers(before);

      return link;
    }
  }
};
</script>
