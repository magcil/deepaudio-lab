/**
 * Human-readable descriptions for the backbones and pooling methods the worker
 * publishes. Unknown names fall back to no description, so new models added on
 * the backend still show up in the forms.
 */

export const BACKBONE_INFO: Record<string, { label: string; description: string }> = {
  beats: {
    label: 'BEATs',
    description: 'Transformer pre-trained with acoustic tokenizers. Strong general-purpose audio representations.',
  },
  passt: {
    label: 'PaSST',
    description: 'Patchout spectrogram transformer. Efficient training with patch dropout for speed and regularization.',
  },
  mobilenet_05_as: {
    label: 'MobileNet 0.5× (AudioSet)',
    description: 'Lightweight MobileNetV3 CNN distilled from transformers. Fastest option, smallest footprint.',
  },
  mobilenet_10_as: {
    label: 'MobileNet 1.0× (AudioSet)',
    description: 'Balanced MobileNetV3 CNN. Good trade-off between size and accuracy.',
  },
  mobilenet_40_as: {
    label: 'MobileNet 4.0× (AudioSet)',
    description: 'Largest MobileNetV3 variant. Highest accuracy of the CNN family, more compute.',
  },
}

export const POOLING_INFO: Record<string, { label: string; description: string }> = {
  gap: { label: 'Global average', description: 'Averages features over time. Simple and robust.' },
  simpool: { label: 'SimPool', description: 'Lightweight attention that learns how to weight frames over time.' },
  ep: { label: 'Efficient probing', description: 'Attentive pooling tuned for a good accuracy / efficiency trade-off.' },
}

export function backboneLabel(name: string): string {
  return BACKBONE_INFO[name]?.label ?? name
}

export function poolingLabel(name: string): string {
  return POOLING_INFO[name]?.label ?? name
}
