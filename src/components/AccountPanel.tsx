import { useCallback, useEffect, useRef, useState } from 'react'
import { useStore } from '../store.js'
import { run as apiRun } from '../api/client.js'
import { clearPluginAccount, loadPluginAccount, savePluginAccount } from '../accounts.js'
import type {
  AccountCaptcha,
  AccountCaptchaSpec,
  AccountField,
  AccountLoginResult,
} from '../types.js'
import { UserIcon, CheckIcon, AlertIcon } from '../icons.js'

interface LoginFeedback {
  loading: boolean
  result?: AccountLoginResult
  error?: string
}

/** 验证码图取址：data URL / http(s) 原样，裸 base64 补 png 前缀（协议允许两种形态）。 */
function captchaImageUrl(image?: string): string | undefined {
  if (!image) return undefined
  if (/^data:/i.test(image)) return image
  if (/^https?:\/\//i.test(image)) return image
  return `data:image/png;base64,${image}`
}

export default function AccountPanel() {
  const plugins = useStore((s) => s.plugins)
  const pluginId = useStore((s) => s.selected.pluginId)
  const plugin = plugins.find((p) => p.id === pluginId)
  const schema = plugin?.accountSchema
  const fields = schema?.loginFields ?? []
  const captchaSpec = schema?.captcha

  const [values, setValues] = useState<Record<string, string>>({})
  const [feedback, setFeedback] = useState<LoginFeedback>(() => ({
    loading: false,
    result: pluginId ? (loadPluginAccount(pluginId) ?? undefined) : undefined,
  }))
  const [captcha, setCaptcha] = useState<AccountCaptcha | null>(null)
  const [captchaLoading, setCaptchaLoading] = useState(false)
  const [captchaError, setCaptchaError] = useState<string | null>(null)
  // 刷新/登录失败可能并发触发取图：只允许最新一轮落状态（旧图晚到不得覆盖新图）。
  const captchaGen = useRef(0)

  // 切换插件时重载该插件已保存的登录态
  useEffect(() => {
    // 作废在途取图：旧插件的图晚到不得落到新插件表单
    captchaGen.current += 1
    setValues({})
    setCaptcha(null)
    setCaptchaError(null)
    setFeedback({
      loading: false,
      result: pluginId ? (loadPluginAccount(pluginId) ?? undefined) : undefined,
    })
  }, [pluginId])

  // 验证码现取：表单打开即取一次；输入变化不重取，点刷新/登录失败才换图。
  const loadCaptcha = useCallback(
    async (inputs: Record<string, string>) => {
      if (!pluginId || !captchaSpec) return
      const gen = ++captchaGen.current
      setCaptchaLoading(true)
      setCaptchaError(null)
      try {
        const res = await apiRun({ pluginId, action: 'captcha', options: { inputs } })
        if (gen !== captchaGen.current) return
        if (res.ok) {
          const data = res.data as AccountCaptcha | null
          setCaptcha(data && typeof data.image === 'string' && data.image ? data : null)
        } else {
          setCaptcha(null)
          setCaptchaError(res.error ?? '验证码加载失败')
        }
      } catch (e) {
        if (gen !== captchaGen.current) return
        setCaptcha(null)
        setCaptchaError(String(e))
      } finally {
        if (gen === captchaGen.current) setCaptchaLoading(false)
      }
    },
    [pluginId, captchaSpec],
  )

  useEffect(() => {
    if (!captchaSpec) return
    void loadCaptcha({})
    // 只随插件/验证码字段切换重取；values 由调用点按需传入，避免打字即刷新
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pluginId, captchaSpec?.field, loadCaptcha])

  if (!pluginId || !schema || fields.length === 0) {
    return (
      <div style={{ padding: 'var(--dc-space-6)' }}>
        <div className="dc-empty">
          <UserIcon size={28} className="dc-empty__icon" />
          <div className="dc-empty__title">无登录项</div>
          <div className="dc-empty__hint">该插件未声明 getAccountSchema（或无 loginFields）</div>
        </div>
      </div>
    )
  }

  function setValue(field: AccountField, value: string) {
    setValues((s) => ({ ...s, [field.name]: value }))
  }

  function setCaptchaValue(spec: AccountCaptchaSpec, value: string) {
    setValues((s) => ({ ...s, [spec.field]: value }))
  }

  /** 登录失败后验证码已被服务端消费：清空答案并换一张（成败都不复用旧图）。 */
  function resetCaptcha(spec: AccountCaptchaSpec) {
    setValues((s) => ({ ...s, [spec.field]: '' }))
    void loadCaptcha(values)
  }

  async function submit() {
    if (!pluginId) return
    setFeedback({ loading: true })
    try {
      const res = await apiRun({
        pluginId,
        action: 'login',
        options: { inputs: values },
      })
      if (res.ok) {
        const result = (res.data ?? {}) as AccountLoginResult
        savePluginAccount(pluginId, result)
        setFeedback({ loading: false, result })
        if (captchaSpec) setCaptchaValue(captchaSpec, '')
      } else {
        setFeedback({ loading: false, error: res.error ?? '登录失败' })
        if (captchaSpec) resetCaptcha(captchaSpec)
      }
    } catch (e) {
      setFeedback({ loading: false, error: String(e) })
      if (captchaSpec) resetCaptcha(captchaSpec)
    }
  }

  const missing =
    fields.some((f) => f.required !== false && !values[f.name]) ||
    // 只有真拿到图才要求答案：取图失败/插件声明了但当前无需验证码（null）时别把登录锁死
    (!!captchaSpec &&
      captchaSpec.required !== false &&
      (captcha != null || captchaLoading) &&
      !values[captchaSpec.field])
  const accountName = feedback.result?.username || feedback.result?.uid

  return (
    <div style={{ padding: 'var(--dc-space-6)', maxWidth: 560 }}>
      <div className="dc-section-label">
        <UserIcon size={14} />
        <span>{plugin?.name ?? pluginId} 登录</span>
      </div>

      {feedback.result && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 'var(--dc-space-2)',
            marginTop: 'var(--dc-space-4)',
          }}
        >
          <span className="dc-status-dot dc-status-dot--ok" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <CheckIcon size={12} />
            {accountName ? `已登录：${accountName}` : (feedback.result.message ?? '已登录')}
          </span>
          <button
            type="button"
            className="dc-btn dc-btn--ghost dc-btn--xs"
            onClick={() => {
              if (!pluginId) return
              clearPluginAccount(pluginId)
              setValues({})
              setFeedback({ loading: false })
              // 回到表单后立即取一张新图（旧图多半已随登录消费）
              if (captchaSpec) void loadCaptcha({})
            }}
            disabled={feedback.loading}
            aria-label="退出登录"
          >
            退出登录
          </button>
        </div>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--dc-space-4)', marginTop: 'var(--dc-space-4)' }}>
        {fields.map((field) => (
          <div className="dc-field" key={field.name}>
            <span className="dc-field__label">
              {field.label}
              {field.required !== false && <span style={{ color: 'var(--dc-color-danger)' }}>*</span>}
            </span>
            <input
              className="dc-input dc-input--mono"
              type={field.type === 'password' ? 'password' : 'text'}
              value={values[field.name] ?? ''}
              onChange={(e) => setValue(field, e.target.value)}
              placeholder={field.placeholder ?? ''}
              aria-label={field.label}
              style={{ width: '100%' }}
            />
          </div>
        ))}

        {captchaSpec && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div className="dc-field">
              <span className="dc-field__label">
                {captchaSpec.label}
                {captchaSpec.required !== false && <span style={{ color: 'var(--dc-color-danger)' }}>*</span>}
              </span>
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  minWidth: 96,
                  minHeight: 32,
                  padding: '0 var(--dc-space-2)',
                  border: '1px solid var(--dc-color-border-strong)',
                  borderRadius: 'var(--dc-radius-sm)',
                  background: 'var(--dc-color-bg-base)',
                }}
              >
                {captchaLoading ? (
                  <span className="dc-spinner" aria-hidden />
                ) : captcha ? (
                  <img
                    src={captchaImageUrl(captcha.image)}
                    alt="验证码"
                    style={{ maxHeight: 32, display: 'block' }}
                  />
                ) : (
                  <span style={{ fontSize: 'var(--dc-font-size-xs)', color: 'var(--dc-color-danger)' }}>
                    {captchaError ?? '未获取'}
                  </span>
                )}
              </span>
              <button
                type="button"
                className="dc-btn dc-btn--ghost dc-btn--xs"
                onClick={() => void loadCaptcha(values)}
                disabled={captchaLoading}
                aria-label="刷新验证码"
              >
                刷新
              </button>
              <input
                className="dc-input dc-input--mono"
                value={values[captchaSpec.field] ?? ''}
                onChange={(e) => setCaptchaValue(captchaSpec, e.target.value)}
                placeholder={captchaSpec.placeholder ?? ''}
                aria-label={captchaSpec.label}
                style={{ width: 140 }}
              />
            </div>
            {captcha?.message && (
              <span style={{ fontSize: 'var(--dc-font-size-xs)', color: 'var(--dc-color-text-tertiary)' }}>
                {captcha.message}
              </span>
            )}
          </div>
        )}

        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--dc-space-2)' }}>
          <button
            type="button"
            className="dc-btn dc-btn--primary dc-btn--xs"
            onClick={submit}
            disabled={feedback.loading || missing}
            aria-label="登录"
          >
            {feedback.loading ? <span className="dc-spinner" aria-hidden /> : null}
            登录
          </button>
          {feedback.error && (
            <span className="dc-status-dot dc-status-dot--error" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <AlertIcon size={12} />
              {feedback.error}
            </span>
          )}
        </div>
      </div>
    </div>
  )
}
