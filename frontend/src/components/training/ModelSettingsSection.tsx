import type { TrainingFormData } from './TrainingForm'
import { BACKBONE_INFO, POOLING_INFO, backboneLabel, poolingLabel } from '../../utils/models'
import Icon from '../ui/Icon'
import { Field, FormSection, YesNo } from '../ui/ui'

interface Props {
  values: Pick<TrainingFormData, 'backbone' | 'poolingMethod' | 'pretrained' | 'freezeBackbone' | 'checkpoint'>
  onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => void
  onToggle: (name: keyof TrainingFormData, value: boolean) => void
  backbones: string[]
  poolingMethods: string[]
  fieldErrors: Record<string, string>
}

/** Keeps the current value selectable even before the worker's option list arrives. */
function withCurrent(list: string[], current: string): string[] {
  return current && !list.includes(current) ? [current, ...list] : list
}

export default function ModelSettingsSection({ values, onChange, onToggle, backbones, poolingMethods, fieldErrors }: Props) {
  const backboneHelp = BACKBONE_INFO[values.backbone]?.description
  const poolingHelp = POOLING_INFO[values.poolingMethod]?.description

  return (
    <FormSection step={2} title="Model" description="Backbone → pooling → linear classification head.">
      <div className="field-grid">
        <Field label="Backbone" htmlFor="backbone" error={fieldErrors.backbone}>
          <select id="backbone" name="backbone" className="select" value={values.backbone} onChange={onChange} aria-invalid={!!fieldErrors.backbone}>
            {withCurrent(backbones, values.backbone).map(b => (
              <option key={b} value={b}>{backboneLabel(b)}</option>
            ))}
          </select>
        </Field>

        <Field label="Pooling method" htmlFor="poolingMethod" error={fieldErrors.pooling}>
          <select id="poolingMethod" name="poolingMethod" className="select" value={values.poolingMethod} onChange={onChange} aria-invalid={!!fieldErrors.pooling}>
            {withCurrent(poolingMethods, values.poolingMethod).map(p => (
              <option key={p} value={p}>{poolingLabel(p)}</option>
            ))}
          </select>
        </Field>

        {(backboneHelp || poolingHelp) && (
          <div className="span-2 option-help">
            <Icon name="info" size={14} />
            <span>
              {backboneHelp && <><b>{backboneLabel(values.backbone)}:</b> {backboneHelp} </>}
              {poolingHelp && <><b>{poolingLabel(values.poolingMethod)}:</b> {poolingHelp}</>}
            </span>
          </div>
        )}

        <Field label="Pretrained weights" help={values.pretrained ? 'Start from pretrained weights.' : 'Train from random initialisation.'}>
          <YesNo label="Pretrained weights" value={values.pretrained} onChange={v => onToggle('pretrained', v)} />
        </Field>

        <Field label="Freeze backbone" help={values.freezeBackbone ? 'Only the classification head is trained.' : 'The whole network is fine-tuned.'}>
          <YesNo label="Freeze backbone" value={values.freezeBackbone} onChange={v => onToggle('freezeBackbone', v)} />
        </Field>

        <Field label="Checkpoint name" htmlFor="checkpoint" error={fieldErrors.checkpoint} help="Saved as a .pt file." className="span-2">
          <input
            id="checkpoint"
            name="checkpoint"
            className="input"
            type="text"
            placeholder="e.g. gtzan_beats"
            value={values.checkpoint}
            onChange={onChange}
            aria-invalid={!!fieldErrors.checkpoint}
            required
          />
        </Field>
      </div>
    </FormSection>
  )
}
