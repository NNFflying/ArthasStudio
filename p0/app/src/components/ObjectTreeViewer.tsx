import { useState } from 'react';
import { Check, ChevronDown, ChevronRight, Copy } from 'lucide-react';
import type { OgnlNode } from '../lib/observation';

function TreeNode({ node, depth, defaultDepth }: { node: OgnlNode; depth: number; defaultDepth: number }) {
  const [open, setOpen] = useState(depth < defaultDepth);
  const [copied, setCopied] = useState(false);
  const hasChildren = node.children.length > 0;
  const isLeaf = !hasChildren;
  const label = node.label || 'value';
  const copy = () => {
    const text = node.text ?? label;
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1200);
      }).catch(() => undefined);
    }
  };
  return (
    <div className="ot-node">
      <div className="ot-row" style={{ paddingLeft: 2 + depth * 16 }}>
        {hasChildren ? (
          <button type="button" className="ot-toggle" onClick={() => setOpen((v) => !v)} aria-label={open ? '折叠节点' : '展开节点'}>
            {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          </button>
        ) : (
          <span className="ot-leaf-dot" />
        )}
        <span className={'ot-label' + (hasChildren ? ' is-container' : '')}>
          {isLeaf && node.text != null && node.label !== node.text ? (
            <>
              <span className="ot-key">{label}</span>
              <span className="ot-eq"> = </span>
              <span className="ot-type">{node.text}</span>
            </>
          ) : isLeaf ? (
            <span className="ot-type">{label}</span>
          ) : (
            <>
              <span className="ot-type">{label}</span>
              <span className="ot-count">({node.children.length})</span>
            </>
          )}
        </span>
        {hasChildren && !open ? (
          <span className="ot-preview mono" title={node.children.map((c) => c.label).join(', ')}>
            {node.children.slice(0, 4).map((c) => c.label).join(', ')}{node.children.length > 4 ? ' …' : ''}
          </span>
        ) : null}
        <button type="button" className="ot-copy" onClick={copy} title="复制该节点值" aria-label="复制该节点值">
          {copied ? <Check size={11} /> : <Copy size={11} />}
        </button>
      </div>
      {hasChildren && open ? (
        <div className="ot-children">
          {node.children.map((child) => (
            <TreeNode key={child.id} node={child} depth={depth + 1} defaultDepth={defaultDepth} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

export default function ObjectTreeViewer({ node, defaultDepth = 2 }: { node: OgnlNode; defaultDepth?: number }) {
  return (
    <div className="ot-root">
      <TreeNode node={node} depth={0} defaultDepth={defaultDepth} />
    </div>
  );
}
