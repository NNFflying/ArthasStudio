import { useEffect } from 'react';
import { Cpu, Plug, X } from 'lucide-react';
import ConnectionForm from './ConnectionForm';
import { useConnection } from '../state/ConnectionContext';
import { useJvmPicker } from '../state/JvmPickerContext';

export default function ConnectionDialog() {
  const { dialogOpen, closeDialog, connection } = useConnection();
  const { openPicker } = useJvmPicker();

  useEffect(() => {
    if (!dialogOpen) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeDialog();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [dialogOpen, closeDialog]);

  if (!dialogOpen) return null;

  return (
    <div className="overlay conn-overlay" onMouseDown={closeDialog} role="presentation">
      <div
        className="card conn-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="连接 Arthas"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="conn-dialog-head">
          <div>
            <div className="eyebrow">CONNECTION · HTTP API</div>
            <h2>
              <Plug size={18} />
              连接 Arthas
            </h2>
          </div>
          <button type="button" className="icon-btn" onClick={closeDialog} aria-label="关闭连接设置" title="关闭">
            <X size={17} />
          </button>
        </div>

        <ConnectionForm />

        <div className="conn-steps">
          <div className="conn-steps-title">如何启动本地 Arthas HTTP API</div>
          <ol>
            <li>
              启动目标 JVM（P0 演示应用）：
              <code>java -jar p0/demo-app/target/demo-app.jar</code>
              <span>启动日志出现 <code>DEMO_READY pid=...</code> 后记下 PID。</span>
            </li>
            <li>
              附加 Arthas 并开放 HTTP 端口：
              <code>java -jar p0/tools/arthas-boot.jar --attach-only --http-port 8563 --telnet-port 3658 &lt;pid&gt;</code>
            </li>
            <li>
              <span className="conn-step-inline">
                回到这里填写 <code>http://127.0.0.1:8563</code>，点击「连接 Arthas」。
              </span>
            </li>
          </ol>
          <div className="conn-dialog-foot">
            <span>{connection.status === 'connected' ? '连接已建立，可直接查看实时监控或使用终端。' : '首次验证会依次调用 version 与 session 命令。'}</span>
            <div className="conn-dialog-actions">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  closeDialog();
                  openPicker();
                }}
              >
                <Cpu size={13} />
                选择运行中的 JVM
              </button>
              <button type="button" className="btn btn-sm" onClick={closeDialog}>
                {connection.status === 'connected' ? '完成' : '关闭'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
