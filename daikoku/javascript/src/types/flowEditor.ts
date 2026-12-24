import React, { ComponentType, ReactNode } from 'react';
import {IProcessTemplate, IValidationStep} from "./api";
export type FlowEditorCard = { id: string; type: string };

export type CardContentProps<Data> = {
  data: Data;
};

export type CardTypeDefinition<Data> = {
  label: string;
  icon?: ReactNode;
  getTitle?: (data: Data) => string | undefined;
  Content: ComponentType<CardContentProps<Data>>;
  onEdit?: (card: Data) => void;
  canAdd?: boolean;
  unavailableReason?: string;
  canMove?: boolean;
  canDelete?: boolean;
  canEdit?: boolean;
};

export type CardTypeCatalog<Card extends FlowEditorCard> = {
  [Type in Card['type']]?: CardTypeDefinition<Card & { type: Type }>;
};

export type FlowEditorProps<Card extends FlowEditorCard> = {
  value: readonly Card[];
  onChange: (value: Card[]) => void;
  onEdit?: (card: Card) => void;
  onAdd: (type: Card['type'], index: number) => void;
  cardTypes: CardTypeCatalog<Card>;
  labels: {
    palette: string;
    hint: string;
    insert: (position: number) => string;
    unavailable: string;
    invalidPosition: string;
    cannotMove: string;
    listChanged: string;
  };
  start: ReactNode;
  end: ReactNode;
  canInsertAt?: (type: Card['type'], index: number) => boolean;
  canMoveTo?: (card: Card, destination: number) => boolean;
  onSelectTemplate?: (templateId: string | null, steps: Array<Card>) => void;
  lockCardActions?: boolean;
  templates?: Array<{
    id: string;
    name: string;
    steps: Card[];
  }>;
};
