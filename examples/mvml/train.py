"""Test MVML dependencies and output handling with generated data only."""
import argparse
import io
import json
import os
from pathlib import Path
import sys

import h5py
import matplotlib
matplotlib.use('Agg')
from matplotlib import pyplot as plt
import numpy as np
from scipy import io as sio
from sklearn.metrics import average_precision_score
import torch
from torch import nn


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--device', default='cpu', help='cpu, auto or cuda:N')
    parser.add_argument('--seed', type=int, default=3)
    args = parser.parse_args()
    requested = args.device
    if requested == 'auto':
        requested = 'cuda:0' if torch.cuda.is_available() else 'cpu'
    device = torch.device(requested)
    if device.type not in ('cpu', 'cuda'):
        parser.error('Expected cpu, auto or cuda:N')
    if device.type == 'cuda' and (not torch.cuda.is_available() or
                                  (device.index or 0) >= torch.cuda.device_count()):
        parser.error('The requested GPU is unavailable')
    torch.set_num_threads(1)
    torch.manual_seed(args.seed)
    print('Synthetic MVML test |', sys.executable, '| torch', torch.__version__, '|', device)
    print('6 views | 4 labels | 100 samples | generated in memory')
    x = torch.randn(100, 6, 8)
    y = (x.mean(dim=1)[:, :4] > 0).float()
    observed = (torch.rand(100, 6) > .45).float().unsqueeze(-1)
    known = (torch.rand(100, 4) > .5).float()
    buf = io.BytesIO()
    sio.savemat(buf, {'views': x.numpy()})
    buf.seek(0)
    x = torch.from_numpy(sio.loadmat(buf)['views'])
    with h5py.File('views.h5', 'w', driver='core', backing_store=False) as f:
        f['labels'] = y.numpy()
        if not np.array_equal(f['labels'][:], y.numpy()):
            raise ValueError('HDF5 round trip failed')
    features = ((x * observed).sum(dim=1) / observed.sum(dim=1).clamp_min(1)).to(device)
    model = nn.Linear(8, 4).to(device)
    optimizer = torch.optim.Adam(model.parameters(), lr=.04)
    y, known = y.to(device), known.to(device)
    losses = []
    for step in range(10):
        optimizer.zero_grad()
        element = nn.functional.binary_cross_entropy_with_logits(model(features), y, reduction='none')
        loss = (element * known).sum() / known.sum()
        loss.backward()
        if not torch.isfinite(model.weight.grad).all():
            raise ValueError('Non-finite gradient')
        optimizer.step()
        losses.append(loss.item())
        print(f'epoch={step+1} loss={loss.item():.5f}', flush=True)
    with torch.no_grad():
        ap = average_precision_score(y.cpu().numpy(), model(features).cpu().numpy(), average='micro')
    out = Path(os.environ.get('VELA_OUTPUT_DIR', 'outputs'))
    out.mkdir(exist_ok=True, parents=True)
    metrics = dict(steps=10, loss=losses[-1], initial_loss=losses[0], synthetic_train_micro_AP=float(ap))
    (out / 'metrics.json').write_text(json.dumps(metrics, allow_nan=False, indent=2), encoding='utf8')
    fig, ax = plt.subplots(figsize=(5.8, 3.1), layout='constrained')
    ax.plot(range(1,11), losses, color='#396ED2', lw=2.2, marker='o', ms=4)
    ax.set(xlabel='Training step', ylabel='Masked training loss', xticks=range(1,11))
    ax.spines[['top','right']].set_visible(False)
    fig.savefig(out / 'loss.png', dpi=170)
    plt.close(fig)
    print('Complete. Generated data only. Training metrics are for diagnostics.')


if __name__ == '__main__':
    main()
