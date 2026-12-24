import { Fragment, useContext, useEffect, useRef, useState } from 'react';
import type { DragEvent } from 'react';
import { GripHorizontal, GripVertical, Minus, Pencil, Plus, Trash, GridLinesVertical } from 'lucide-react';
import type { FlowEditorCard, FlowEditorProps } from '../../types/flowEditor';
import classNames from 'classnames';
import { I18nContext } from '../../contexts';
import Select from "react-select";

const dragFormat = 'application/x-flow-editor-card';
const minZoom = 50;
const maxZoom = 150;
const zoomStep = 10;

export const FlowEditor = <Card extends FlowEditorCard>({
  value,
  onChange,
  onEdit,
  onAdd,
  cardTypes,
  labels,
  start,
  end,
  canInsertAt,
  canMoveTo,
  templates,
  onSelectTemplate,
  lockCardActions
}: FlowEditorProps<Card>) => {
  const { translate } = useContext(I18nContext);

  const [selectedType, setSelectedType] = useState<Card['type'] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const [zoom, setZoom] = useState(100);
  const editorRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (selectedType === null) return;
    const cancelOnOutsideClick = (event: MouseEvent) => {
      const target = event.target;
      if (
        target instanceof Element &&
        editorRef.current?.contains(target)
      ) {
        return;
      }

      setSelectedType(null);
    };
    document.addEventListener('click', cancelOnOutsideClick);
    return () => document.removeEventListener('click', cancelOnOutsideClick);
  }, [selectedType]);
  const dragSource = useRef<
    { kind: 'card'; id: string; index: number } | { kind: 'type'; type: Card['type'] } | null
  >(null);
  const catalogTypes = Object.keys(cardTypes) as Card['type'][];
  const activeType =
    !lockCardActions &&
    selectedType !== null &&
    cardTypes[selectedType]?.canAdd !== false
      ? selectedType
      : null;
  const idCounts = new Map<string, number>();
  for (const card of value) {
    idCounts.set(card.id, (idCounts.get(card.id) ?? 0) + 1);
  }

  const definitionFor = <Type extends Card['type']>(type: Type) => {
    return Object.hasOwn(cardTypes, type) ? cardTypes[type] : undefined;
  };

  const addCard = (type: Card['type'], index: number) => {
    const definition = definitionFor(type);
    if (!definition) {
      setError(labels.unavailable);
      return;
    }
    if (definition.canAdd === false) {
      setError(definition.unavailableReason ?? labels.unavailable);
      return;
    }
    if (canInsertAt && !canInsertAt(type, index)) {
      setError(labels.invalidPosition);
      return;
    }
    setSelectedType(null);
    setError(null);
    onAdd(type, index);
  };

  const moveCard = (from: number, insertionIndex: number) => {
    const card = value[from];
    if (!card || !card.id || idCounts.get(card.id) !== 1) {
      setError(labels.cannotMove);
      return;
    }
    if (definitionFor(card.type)?.canMove === false) return;

    const destination = insertionIndex > from ? insertionIndex - 1 : insertionIndex;
    if (canMoveTo && !canMoveTo(card, destination)) {
      setError(labels.invalidPosition);
      return;
    }
    if (destination === from) return;
    const next = value.filter((_, index) => index !== from);
    next.splice(destination, 0, card);
    onChange(next);
    setSelectedType(null);
    setError(null);
  };

  const isOwnDrag = (event: DragEvent) => {
    return dragSource.current !== null && event.dataTransfer.types.includes(dragFormat);
  };

  const endDrag = () => {
    dragSource.current = null;
    setDragging(false);
    setDropAt(null);
  };

  const canDropAt = (index: number) => {
    if (lockCardActions) return false;
    const source = dragSource.current;
    if (!source) return false;

    if (source.kind === 'type') {
      return !canInsertAt || canInsertAt(source.type, index);
    }

    const card = value[source.index];
    if (!card) return false;

    const destination = index > source.index ? index - 1 : index;
    return !canMoveTo || canMoveTo(card, destination);
  };

  const dropCard = (event: DragEvent, index: number) => {
    if (!isOwnDrag(event)) return;
    event.preventDefault();

    if (!canDropAt(index)) {
      endDrag();
      return;
    }

    const source = dragSource.current;
    endDrag();
    if (source?.kind === 'type') {
      addCard(source.type, index);
      return;
    }
    if (!source || value[source.index]?.id !== source.id) {
      setError(labels.listChanged);
      return;
    }
    moveCard(source.index, index);
  };

  const renderSlot = (index: number) => {
    const canInsertSelectedType =
      activeType !== null && (!canInsertAt || canInsertAt(activeType, index));
    const canDropDraggedCard = dragging && canDropAt(index);

    const isSlotAvailable = canInsertSelectedType || canDropDraggedCard;
    return (
      <div
        className={classNames('flow-editor__slot position-relative d-grid', {
          'flow-editor__slot--over': dropAt === index,
          '--disabled': !isSlotAvailable
        })}
        onDragOver={(event) => {
          if (isOwnDrag(event) && canDropAt(index)) {
            event.preventDefault();
            event.dataTransfer.dropEffect = dragSource.current?.kind === 'type' ? 'copy' : 'move';
            setDropAt(index);
          }
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropAt(null);
        }}
        onDrop={(event) => dropCard(event, index)}
      >
        <span
          className="flow-editor__connector position-absolute top-50 start-0 end-0 pe-none"
          aria-hidden="true"
        />
        {isSlotAvailable && (
          <button
            className="btn --icon-only --secondary"
            style={{ zIndex: 1 }}
            type="button"
            aria-label={labels.insert(index + 1)}
            tabIndex={activeType === null ? -1 : 0}
            onClick={() => {
              if (activeType !== null) addCard(activeType, index);
            }}
          >
            <Plus />
          </button>
        )}
      </div>
    );
  };

  const renderCard = <Type extends Card['type']>(card: Card & { type: Type }, index: number) => {
    const definition = definitionFor(card.type);
    const invalidId = !card.id || idCounts.get(card.id) !== 1;
    const Content = definition?.Content;
    const type = definition?.label ?? card.type
    const title = invalidId ? undefined : definition?.getTitle?.(card);
    return (
      <article className="flow-editor__card" aria-label={definition?.label ?? card.type}>
        <header className="flow-editor__card-header">
          <span
            className="flow-editor__handle d-flex justify-content-center p-1 mb-2 user-select-none"
            role="img"
            aria-disabled={lockCardActions || invalidId || definition?.canMove === false}
            draggable={!lockCardActions && !invalidId && definition?.canMove !== false}
            aria-label={translate('flow.editor.step.header.aria.label')}
            title={translate('flow.editor.step.header.title')}
            onDragStart={(event) => {
              if (lockCardActions || invalidId || definition?.canMove === false) {
                event.preventDefault();
                return;
              }
              setSelectedType(null);
              dragSource.current = { kind: 'card', id: card.id, index };
              setDragging(true);
              event.dataTransfer.effectAllowed = 'move';
              event.dataTransfer.setData(dragFormat, card.id);
              const element = event.currentTarget.closest('article');
              if (element) event.dataTransfer.setDragImage(element, 24, 24);
            }}
            onDragEnd={endDrag}
          >
            <GripHorizontal className="pe-none" size={20} aria-hidden="true" />
          </span>
          <div className="flow-editor__card-title d-flex align-items-center gap-2">
            {definition?.icon && (
              <span className="flow-editor__type-icon d-grid" aria-hidden="true">
                {definition.icon}
              </span>
            )}
            <div className="flow-editor__card-heading flex-grow-1">
              <span className="flow-editor__card-type d-block fw-normal">
                {definition?.label ?? card.type}
              </span>
              {title && <h3 className="flow-editor__card-subtitle m-0 fw-bold">{title}</h3>}
            </div>
          </div>
        </header>
        {invalidId ? (
          <p role="alert">
            {translate('flow.editor.step.invalid.id')}
          </p>
        ) : Content ? (
          <div className="flow-editor__content">
            <Content data={card} />
          </div>
        ) : (
          <p role="alert">
            {translate('flow.editor.step.unavailable.type')}
          </p>
        )}
        <footer className="flow-editor__actions d-flex flex-wrap gap-1 justify-content-between p-2">
          {!lockCardActions && definition?.canDelete !== false &&
            <button
              className="btn --small --secondary"
              type="button"
              disabled={invalidId}
              aria-label={translate({
                key: 'flow.editor.step.delete.aria.label',
                replacements: [title ?? type]
              })}
              onClick={() => {
                onChange(value.filter((_, position) => position !== index));
                setSelectedType(null);
              }}
            >
              <Trash aria-hidden="true" />
              {translate('flow.editor.step.delete')}
            </button>}
          {!lockCardActions && definition?.canEdit !== false &&
            <button
              className="btn --small --secondary"
              type="button"
              disabled={invalidId || !Content || (!definition?.onEdit && !onEdit)}
              onClick={() => {
                if (definition?.onEdit) definition.onEdit(card);
                else onEdit?.(card);
              }}
            >
              <Pencil aria-hidden="true" />
              {translate('flow.editor.step.edit')}
            </button>}
        </footer>
      </article>
    );
  };

  return (
    <section
      ref={editorRef}
      className={`flow-editor w-100 text-start${dragging || activeType !== null ? ' flow-editor--inserting' : ''}`}
      aria-label={translate('flow.editor.aria.label')}
    >
      <div
        className="flow-editor__palette position-sticky top-0 z-2"
        role="group"
        aria-label={labels.palette}
      >

        <div className="flow-editor__palette-help d-flex flex-wrap align-items-center gap-2 mb-2 small">
          {labels.hint}
        </div>
        <div className="d-flex flex-wrap justify-content-between align-items-center gap-2">
          <div className="flow-editor__palette-types d-flex flex-wrap align-items-center gap-2">
            {catalogTypes.map((type) => {
              const definition = cardTypes[type];
              if (!definition) return null;

              const unavailable = lockCardActions || definition.canAdd === false;
              const reason = unavailable
                ? (definition.unavailableReason ?? labels.unavailable)
                : undefined;
              const isActive = activeType === type;
              return (
                <span key={type} title={reason} className="mw-100">
                  <button
                    type="button"
                    className={classNames("btn --secondary --draggable", { active: isActive })}
                    aria-label={definition.label}
                    aria-pressed={isActive}
                    disabled={unavailable}
                    draggable={!unavailable}
                    onClick={() => setSelectedType(isActive ? null : type)}
                    onDragStart={(event) => {
                      if (unavailable) {
                        event.preventDefault();
                        return;
                      }
                      setSelectedType(null);
                      dragSource.current = { kind: 'type', type };
                      setDragging(true);
                      event.dataTransfer.effectAllowed = 'copy';
                      event.dataTransfer.setData(dragFormat, type);
                    }}
                    onDragEnd={endDrag}
                  >
                    <GripVertical size={18} className='drag-icon' />
                    {definition.icon}
                    {definition.label}
                  </button>
                </span>
              );
            })}

            <GridLinesVertical />
            <Select
              classNamePrefix="reactSelect"
              className="reactSelect"
              options={[
                { value: '', label: 'Aucun template' },
                ...(templates ?? []).map((template) => ({
                  value: template.id,
                  label: template.name,
                })),
              ]}
              onChange={(option) => {
                if (!option?.value) {
                  onChange([]);
                  onSelectTemplate?.(null, []);
                  return;
                }

                const template = templates?.find((item) => item.id === option.value);
                if (!template) return;

                onChange(template.steps);
                onSelectTemplate?.(template.id, template.steps);
              }}
            />
            <button
              type="button"
              className="btn --secondary --icon-only"
              onClick={() => onSelectTemplate?.(null, [...value])}
            >
              Extraire du modèle
            </button>
          </div>

        </div>
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="flow-editor__viewport w-100 overflow-x-auto px-3 pt-3">
        <div className="flow-editor__sequence d-flex align-items-center" style={{ zoom: zoom / 100 }}>
          <div className="flow-editor__endpoint flex-shrink-0">{start}</div>
          {value.map((card, index) => (
            <Fragment
              key={card.id && idCounts.get(card.id) === 1 ? `card:${card.id}` : `invalid:${index}`}
            >
              {renderSlot(index)}
              {renderCard(card, index)}
            </Fragment>
          ))}
          {renderSlot(value.length)}
          <div className="flow-editor__endpoint flex-shrink-0">{end}</div>
        </div>
      </div>
      <div
        className="flow-editor__zoom-controls d-flex justify-content-end"
        role="group"
        aria-label={translate('flow.editor.zoom.label')}
      >
        <div className='flow-editor__zoom  d-flex align-items-center gap-2 p-3'>
          <button
            type="button"
            className="btn --secondary --small --icon-only"
            aria-label={translate('flow.editor.zoom.out')}
            title={translate('flow.editor.zoom.out')}
            disabled={zoom <= minZoom}
            onClick={() => setZoom(current => Math.max(minZoom, current - zoomStep))}
          >
            <Minus aria-hidden="true" />
          </button>
          <output aria-live="polite">{zoom}%</output>
          <button
            type="button"
            className="btn --secondary --small --icon-only"
            aria-label={translate('flow.editor.zoom.in')}
            title={translate('flow.editor.zoom.in')}
            disabled={zoom >= maxZoom}
            onClick={() => setZoom(current => Math.min(maxZoom, current + zoomStep))}
          >
            <Plus aria-hidden="true" />
          </button>
        </div>
      </div>
    </section>
  );
};
