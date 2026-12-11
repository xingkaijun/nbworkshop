import { describe, expect, it } from 'vitest'
import type { AppData } from '../types'
import { buildWorkbookXml } from '../utils/exportExcel'

describe('buildWorkbookXml', () => {
  it('strips invalid XML 1.0 control characters while preserving tabs, newlines and XML escaping', () => {
    // 构造包含 XML 1.0 非法控制字符、合法空白控制字符以及 XML 特殊字符的看板数据
    const invalidChars = '\u0000\u0001\u0008\u000B\u000C\u000E\u001F\u007F'
    const data: AppData = {
      version: 3,
      projects: [
        { id: 'p1', name: `Alpha${invalidChars} & <Beta>`, color: '#2A78D6', order: 0, active: true },
      ],
      ships: [
        {
          id: 's1',
          projectId: 'p1',
          hullNumber: `H\u00009101\u001F`,
          startDate: '2026-01-01',
          dockInDate: '2026-02-01',
          dockOutDate: '2026-03-01',
          deliveryDate: '2026-04-01',
          order: 0,
        },
      ],
      people: [
        { id: 'e1', name: `Zhang\u0007San`, specialty: `Hull\u000BDesign`, note: '', active: true },
      ],
      assignments: [
        {
          id: 'a1',
          personId: 'e1',
          projectId: 'p1',
          startDate: '2026-01-10',
          endDate: '2026-01-20',
          note: `Line1\tCol2\nLine2\r\nEnd\u0000\u000C\u007F"quote"`,
        },
      ],
    }

    const xml = buildWorkbookXml(data)

    // 验证非法控制字符已全部清除
    for (let i = 0; i < xml.length; i += 1) {
      const code = xml.charCodeAt(i)
      const isInvalidControl =
        (code <= 0x1f && code !== 0x09 && code !== 0x0a && code !== 0x0d) || code === 0x7f
      expect(isInvalidControl).toBe(false)
    }

    // 验证 XML 转义及合法控制字符（制表符、换行符、回车符）保留完整
    expect(xml).toContain('Alpha &amp; &lt;Beta&gt;')
    expect(xml).toContain('H9101')
    expect(xml).toContain('ZhangSan')
    expect(xml).toContain('HullDesign')
    expect(xml).toContain('Line1\tCol2\nLine2\r\nEnd&quot;quote&quot;')
  })
})
