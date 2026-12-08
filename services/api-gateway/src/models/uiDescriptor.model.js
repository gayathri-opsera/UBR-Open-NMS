'use strict';
const mongoose = require('mongoose');

// Schema for a single field binding in the builder
const FieldSchema = new mongoose.Schema({
  fieldId:       String,  // unique within section
  elementType:   { type: String, enum: ['heading', 'sub-heading', 'field-label', 'table-block', 'divider'] },
  label:         String,
  labelLevel:    { type: String, enum: ['heading', 'sub-heading', 'field'] },
  // MIB binding
  mibObject:     String,   // object name e.g. 'radioTxPower'
  oid:           String,   // e.g. '.1.3.6.1.4.1.14125.1.1.2.0'
  syntax:        String,   // e.g. 'Integer32 (0..30)'
  units:         String,
  access:        { type: String, enum: ['read-only', 'read-write', 'not-accessible', null] },
  // Widget config
  widget:        String,   // 'slider', 'toggle', 'gauge', 'dropdown', 'text', 'status-badge', 'rate-chart', 'duration', 'data-table'
  minValue:      Number,
  maxValue:      Number,
  pollInterval:  { type: Number, default: 30 },
  writeMode:     { type: String, enum: ['apply-button', 'direct', null] },
  helpText:      String,
  confirmWrite:  { type: Boolean, default: false },
  enumMap:       mongoose.Schema.Types.Mixed,  // { '1': 'up', '2': 'down' }
  /** Where the value comes from: 'mib' (oid, default) | 'static' (staticValue) | 'calc' (calc). */
  valueSource:   { type: String, enum: ['mib', 'static', 'calc', null] },
  staticValue:   String,
  /** { expr, format, decimals, inputs: [{ name, oid, sample }] } — see live/calcExpr.js */
  calc:          mongoose.Schema.Types.Mixed,
  /** How the label was chosen: 'custom' | 'mibName' | 'mibDescription' (the label text itself is always stored). */
  labelSource:   String,
  /** Values that mean "no value" for this field (default: -1, -NA-, NA, -) — shown as an empty value. [] = show them as they are. */
  emptyValues:   { type: [String], default: undefined },
  /** Device layout: leave this row out of Node View while the device has no value for it (rows the device UI itself hides, e.g. by radio mode). */
  uiHideWhenEmpty: Boolean,
  /** Device layout: show this row only while sibling fields have these values — [{ field: fieldId, in?: [raw…], notIn?: [raw…] }], all must hold (the device UI shows rows by radio mode / DDRS state). */
  uiShowWhen:    mongoose.Schema.Types.Mixed,
  /** Device layout: polled like any field but never drawn (feeds "show when" rules and "options from"). */
  uiHidden:      Boolean,
  /** Table column: key of the "View Options" checkbox that shows/hides this column (the device's data-col). Absent = always shown. */
  uiColKey:      String,
  /** Device layout: dropdown options taken from a sibling field's value (the device's own list, "36( 5180 MHz ),37( 5185 MHz )…") instead of the fixed enumMap. */
  optionsFrom:   String,
  /** Device layout: options that depend on sibling fields' (pending) values — { dependsOn:[fieldId…], table:{ 'raw1|raw2': "36( 5180 MHz ),…" }, resetOnChange?, resetTo? }. */
  optionsBy:     mongoose.Schema.Types.Mixed,
  /** Device layout: this field edits a LIST of numeric ids (the VLAN trunk list) — { deleteParam: parameterId of the 'delete one id' object, max, minId, maxId }. The field's own object adds one id per SET. */
  idList:        mongoose.Schema.Types.Mixed,
  order:         Number,
});

const SectionSchema = new mongoose.Schema({
  sectionId:     String,
  title:         String,
  columns:       { type: Number, default: 2, enum: [1, 2] },  // 1 or 2 column layout
  fullWidth:     { type: Boolean, default: false },  // true for table blocks
  pollInterval:  { type: Number, default: 30 },
  /** Real-time refresh of this section in Node View, in seconds (0 = off). Read-only sections only. */
  liveRefreshSeconds: { type: Number, default: 0 },
  writeMode:     { type: String, enum: ['apply-button', 'direct', 'read-only'], default: 'read-only' },
  /** Optional Node View tree position (sidebar Page / Parent / Tab). Empty = legacy flat layout (screen name / section title). */
  uiPage:        String,
  uiParent:      String,
  uiTab:         String,
  /** Device-style view (Builder v2): page heading, note under the form, and how the section is drawn. */
  uiTitle:       String,
  uiNote:        String,
  uiLayout:      { type: String, enum: ['form', 'card', 'table', 'matrix', 'charts', null] },
  /** Summary cards only: pin the card to the left or right column (empty = flow). */
  uiColumn:      { type: String, enum: ['left', 'right', null] },
  /** Skip this section (and an emptied tab / menu item) in Node View when the device returns no data for it. */
  uiHideWhenEmpty: Boolean,
  /** 'matrix' layout: { columns: [{ index, label }], hideEmptyColumns } — one column per table row (radio), rows = the section's fields. */
  uiMatrix:      mongoose.Schema.Types.Mixed,
  /** layout 'charts' (Monitor > Graphs): { row, charts:[{ id, title, unit?, decimals?, export?:{ formats:['csv','xlsx'] } (per-graph data export buttons), multiAxis?, series:[{ param, label, rate?, perLink?, unit?, axis?: left|right|left2|right2, color? }] }] } — history charts of the fields of this section */
  uiCharts:      mongoose.Schema.Types.Mixed,
  /** layout 'table': "☰ View Options" checkbox menu like the device's link-statistics page — { options: [{ key, label, default }] }; columns join a checkbox through their uiColKey. */
  uiColumnMenu:  mongoose.Schema.Types.Mixed,
  fields:        [FieldSchema],
  order:         Number,
});

const UiDescriptorSchema = new mongoose.Schema({
  descriptorId:         { type: String, unique: true },
  nodeViewId:           String,
  screenName:           { type: String, required: true },
  deviceProfile:        String,  // e.g. '[Vendor] - [Product family]'
  productDefinitionId:  String,  // linked after publish
  vendor:               String,
  productFamily:        String,
  mibModule:            String,  // e.g. 'SAMPLE-RADIO-MIB'
  status:               { type: String, enum: ['draft', 'published'], default: 'draft' },
  sections:             [SectionSchema],
  /** Device-style header for Builder v2 (product name, version line, uptime, radio badges). Optional. */
  deviceUi:             mongoose.Schema.Types.Mixed,
  /** 'device' = Builder v2 screen: Node View renders it in the device's own look. Absent/'classic' = the original card layout. */
  layoutMode:           { type: String, enum: ['classic', 'device', null] },
  /** Screen-wide default poll interval (seconds) given to new sections; each section can override it. */
  defaultPollInterval:  Number,
  generatedXml:         String,  // cached XML output
  /** Full MibObjectSummary array for ALL objects selected in Stage 1.
   *  Stored so any admin can restore the session without re-uploading the MIB. */
  selectedObjects:      { type: [mongoose.Schema.Types.Mixed], default: [] },
  createdBy:            String,
  updatedBy:            String,
  createdAt:            { type: Date, default: Date.now },
  updatedAt:            { type: Date, default: Date.now },
}, { collection: 'ui_descriptor_drafts' });

UiDescriptorSchema.pre('save', function preSave(next) {
  this.updatedAt = new Date();
  next();
});

module.exports = mongoose.model('UiDescriptor', UiDescriptorSchema);
