/**
 * One-click node expansion for Novak hierarchical concept maps.
 *
 * Reuses the conversational editor's `expand_around_node` operation
 * (`POST /api/novak-concept-map/chat-edit`) so clicking 「补充节点内容」
 * (top AI ribbon or floating node AI button) expands 3 interrelated concepts
 * and linking phrases around the currently selected concept node.
 */
import { ref } from 'vue'

import {
  dismissReplacingNotification,
  showReplacingNotification,
} from '@/composables/core/notifications'
import { useLanguage } from '@/composables/core/useLanguage'
import { useNotifications } from '@/composables/core/useNotifications'
import { resolvePaintDiagramSession } from '@/composables/diagram/useDiagramSession'
import { isPlaceholderText } from '@/composables/editor/placeholderText'
import { useLearningAiGate } from '@/composables/learningSpace/useLearningAiGate'
import { useOrgCustomLlm } from '@/composables/llm/useOrgCustomLlm'
import { executeNovakConceptMapChatEdit } from '@/composables/novakConceptMap/useNovakConceptMapChatEdit'
import { useAuthStore } from '@/stores/auth'
import { useLLMResultsStore } from '@/stores/llmResults'
import { useSavedDiagramsStore } from '@/stores/savedDiagrams'
import type { DiagramNode } from '@/types'

const isExpanding = ref(false)
const expandingNodeId = ref<string | null>(null)

export function isExpandableConceptMapNode(node: DiagramNode | undefined | null): boolean {
  if (!node) return false
  if (node.type === 'linking_phrase' || node.data?.novakRole === 'linking_phrase') {
    return false
  }
  if (
    node.id === 'focus-question' ||
    node.id === 'topic' ||
    node.type === 'topic' ||
    node.type === 'center' ||
    node.type === 'boundary' ||
    node.data?.novakRole === 'focus_question'
  ) {
    return false
  }
  return true
}

export function buildNovakNodeExpandInstruction(label: string, language: string): string {
  const cleaned = label.trim()
  if (language === 'zh' || language === 'zh-tw') {
    return `在「${cleaned}」附近拓展部分内容`
  }
  return `Expand around "${cleaned}" with related concepts`
}

export function useNovakConceptMapNodeExpand() {
  const authStore = useAuthStore()
  const llmResultsStore = useLLMResultsStore()
  const savedDiagramsStore = useSavedDiagramsStore()
  const { customLlmEnabled } = useOrgCustomLlm()
  const { requireCapability } = useLearningAiGate()
  const { currentLanguage } = useLanguage()
  const notify = useNotifications()

  function localizedText(zh: string, zhTw: string, en: string): string {
    if (currentLanguage.value === 'zh') return zh
    if (currentLanguage.value === 'zh-tw') return zhTw
    return en
  }

  async function expandAroundNode(nodeId: string | null): Promise<boolean> {
    if (isExpanding.value) return false

    if (!authStore.isAuthenticated) {
      notify.warningKey('notification.signInToUse')
      return false
    }
    if (!requireCapability('conversational_edit')) {
      return false
    }

    const diagramStore = resolvePaintDiagramSession()
    const targetId = nodeId ?? diagramStore.selectedNodes[0] ?? null
    const targetNode = targetId
      ? (diagramStore.data?.nodes ?? []).find((node) => node.id === targetId)
      : undefined

    if (!isExpandableConceptMapNode(targetNode) || !targetNode) {
      notify.warning(
        localizedText(
          '请先选中一个概念节点来补充拓展内容。',
          '請先選中一個概念節點來補充拓展內容。',
          'Please select a concept node to expand around.'
        )
      )
      return false
    }

    const label = (targetNode.text ?? '').trim()
    if (!label || isPlaceholderText(label)) {
      notify.warning(
        localizedText(
          '请先为该概念节点输入有效内容后再补充拓展。',
          '請先為該概念節點輸入有效內容後再補充拓展。',
          'Please enter a valid concept label before expanding.'
        )
      )
      return false
    }

    // Ensure backend selected_node_ids explicitly binds this exact concept node.
    diagramStore.selectNodes([targetNode.id])

    const apiLang =
      currentLanguage.value === 'zh' || currentLanguage.value === 'zh-tw' ? 'zh' : 'en'
    const instruction = buildNovakNodeExpandInstruction(label, currentLanguage.value)

    isExpanding.value = true
    expandingNodeId.value = targetNode.id
    showReplacingNotification(
      localizedText(
        `正在围绕「${label}」补充关联概念…`,
        `正在圍繞「${label}」補充關聯概念…`,
        `Expanding related concepts around "${label}"…`
      ),
      'info',
      15000
    )

    try {
      const outcome = await executeNovakConceptMapChatEdit({
        instruction,
        diagramStore,
        history: [],
        language: apiLang,
        canvasModelChoice: llmResultsStore.canvasModelChoice ?? 'express',
        customLlmEnabled: customLlmEnabled.value,
        diagramId: savedDiagramsStore.activeDiagramId,
      })

      dismissReplacingNotification()
      if (outcome.ok && outcome.mutated) {
        notify.success(outcome.reply)
        return true
      }
      notify.warning(
        outcome.reply ||
          localizedText(
            '未能为该节点补充新概念，请稍后重试。',
            '未能為該節點補充新概念，請稍後重試。',
            'Could not expand new concepts around this node. Please try again.'
          )
      )
      return false
    } catch (error) {
      dismissReplacingNotification()
      const msg = error instanceof Error ? error.message : String(error)
      notify.error(
        localizedText(
          `节点补充失败：${msg}`,
          `節點補充失敗：${msg}`,
          `Node expansion failed: ${msg}`
        )
      )
      return false
    } finally {
      isExpanding.value = false
      expandingNodeId.value = null
    }
  }

  return {
    isExpanding,
    expandingNodeId,
    expandAroundNode,
  }
}
