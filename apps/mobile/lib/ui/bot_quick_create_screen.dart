import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../core/client.dart';
import '../core/models.dart';
import '../platform/speech.dart';
import 'bot_avatar.dart';
import 'bot_chat_screen.dart';
import 'icons.dart';
import 'scope.dart';
import 'strings.dart';
import 'theme.dart';
import 'widgets.dart';

/// P0 Conversational lightweight Bot creation screen.
class BotQuickCreateScreen extends StatefulWidget {
  const BotQuickCreateScreen({super.key});

  @override
  State<BotQuickCreateScreen> createState() => _BotQuickCreateScreenState();
}

class _BotQuickCreateScreenState extends State<BotQuickCreateScreen> {
  final _inputCtrl = TextEditingController();
  final _nameCtrl = TextEditingController();
  final _promptCtrl = TextEditingController();
  final _scroll = ScrollController();

  final List<({String role, String content, BotDraft? draft})> _messages = [];
  bool _manualMode = false;
  bool _promptExpanded = false;
  bool _drafting = false;
  bool _creating = false;
  String _icon = 'nomi:0';
  String _modelRef = '';
  String _error = '';
  String _speechBaseText = '';
  List<ModelOption> _models = const [];
  SpeechInputController? _speech;
  NomiClient? _client;

  static const _avatarPresets = [
    'nomi:0',
    'nomi:1',
    'nomi:2',
    'nomi:3',
    'sprite:0:0',
    'sprite:1:2',
    'sprite:5:3',
  ];

  @override
  void initState() {
    super.initState();
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final scope = AppScope.of(context);
    if (_speech != scope.speech) {
      _speech?.changed.unlisten(_onSpeechChanged);
      _speech = scope.speech;
      _speech?.changed.listen(_onSpeechChanged);
    }
    if (_client == null) {
      _client = scope.client;
      unawaited(_loadModels());
    }
  }

  @override
  void dispose() {
    _speech?.changed.unlisten(_onSpeechChanged);
    if (_speech?.listening == true) unawaited(_speech!.stop());
    _inputCtrl.dispose();
    _nameCtrl.dispose();
    _promptCtrl.dispose();
    _scroll.dispose();
    super.dispose();
  }

  void _onSpeechChanged() {
    if (mounted) setState(() {});
  }

  Future<void> _loadModels() async {
    final c = _client;
    if (c == null || c.phase != Phase.online) return;
    try {
      final cat = await c.getSessionModelCatalog(backend: 'api');
      if (mounted && cat.models.isNotEmpty) {
        setState(() => _models = cat.models);
      }
    } on Object {
      // optional model catalog
    }
  }

  Future<void> _sendDraftMessage([String? preset]) async {
    final client = _client;
    final s = S.of(context);
    if (client == null || client.phase != Phase.online || _drafting) return;
    if (_speech?.listening == true) await _speech!.stop();
    final text = (preset ?? _inputCtrl.text).trim();
    if (text.isEmpty) return;
    if (preset == null) _inputCtrl.clear();

    setState(() {
      _messages.add((role: 'user', content: text, draft: null));
      _drafting = true;
      _error = '';
    });
    _scrollToBottom();

    try {
      final history = [
        for (final m in _messages) {'role': m.role, 'content': m.content},
      ];
      final res = await client.draftBotFromChat(
        messages: history,
        language: s.zh ? 'zh' : 'en',
      );
      if (!mounted) return;
      setState(() {
        _messages.add((role: 'assistant', content: res.reply, draft: res.draft));
        if (res.draft != null) {
          _nameCtrl.text = res.draft!.name;
          _promptCtrl.text = res.draft!.systemPrompt;
          if (res.draft!.icon.isNotEmpty) _icon = res.draft!.icon;
        }
        _drafting = false;
      });
      _scrollToBottom();
    } on Object catch (e) {
      if (!mounted) return;
      setState(() {
        _drafting = false;
        _error = s.sendError(e);
      });
    }
  }

  void _scrollToBottom() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_scroll.hasClients) {
        unawaited(_scroll.animateTo(
          _scroll.position.maxScrollExtent,
          duration: Motion.fast,
          curve: Motion.fluid,
        ));
      }
    });
  }

  Future<void> _createBot({String description = ''}) async {
    final client = _client;
    final s = S.of(context);
    final name = _nameCtrl.text.trim();
    final prompt = _promptCtrl.text.trim();
    if (client == null || client.phase != Phase.online || _creating || name.isEmpty || prompt.isEmpty) return;

    setState(() {
      _creating = true;
      _error = '';
    });
    try {
      final created = await client.createSimpleBot(
        name: name,
        description: description,
        systemPrompt: prompt,
        icon: _icon,
        modelRef: _modelRef,
      );
      if (!mounted) return;
      if (created != null) {
        await Navigator.of(context).pushReplacement(
          MaterialPageRoute<void>(
            builder: (_) => BotChatScreen(botId: created.id, initialBot: created),
          ),
        );
      } else {
        setState(() => _creating = false);
      }
    } on Object catch (e) {
      if (mounted) {
        setState(() {
          _creating = false;
          _error = s.sendError(e);
        });
      }
    }
  }

  Future<void> _toggleVoice() async {
    final sp = _speech;
    final s = S.of(context);
    if (sp == null) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s.voiceUnavailable)));
      return;
    }
    if (sp.listening) {
      await sp.stop();
      return;
    }
    _speechBaseText = _inputCtrl.text;
    await sp.start(
      locale: s.zh ? 'zh-CN' : 'en-US',
      onResult: (recognized, _) {
        if (!mounted) return;
        final trimmed = recognized.trim();
        final combined = _speechBaseText.isEmpty ? trimmed : '$_speechBaseText $trimmed';
        _inputCtrl.value = TextEditingValue(
          text: combined,
          selection: TextSelection.collapsed(offset: combined.length),
        );
      },
      onAudio: (wav) async {
        final c = _client;
        if (c == null || c.phase != Phase.online) return;
        try {
          final txt = await c.transcribeVoice(wav);
          if (!mounted || txt.trim().isEmpty) return;
          final combined = _speechBaseText.isEmpty ? txt.trim() : '$_speechBaseText ${txt.trim()}';
          _inputCtrl.value = TextEditingValue(
            text: combined,
            selection: TextSelection.collapsed(offset: combined.length),
          );
        } on Object {
          // ignore
        }
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final s = S.of(context);
    final c = context.colors;
    final t = context.type;
    final client = _client ?? AppScope.of(context).client;
    final online = client.phase == Phase.online;

    return WarmBackground(
      child: Scaffold(
        key: const Key('bot-quick-create-screen'),
        backgroundColor: Colors.transparent,
        appBar: AppBar(
          leading: IconButton(
            key: const Key('page-back'),
            tooltip: s.back,
            icon: NomiIcon(NomiIconData.arrowLeft, size: IconSizes.lg, color: c.text),
            onPressed: () => Navigator.of(context).maybePop(),
          ),
          title: Text(s.botsCreateTitle, style: t.headline),
          actions: [
            TextButton(
              key: const Key('bot-create-toggle-manual'),
              onPressed: () => setState(() => _manualMode = !_manualMode),
              child: Text(_manualMode ? s.botsCreateChatToggle : s.botsCreateManualToggle),
            ),
          ],
        ),
        body: Column(
          children: [
            if (_error.isNotEmpty)
              Padding(
                padding: const EdgeInsets.fromLTRB(Space.page, 0, Space.page, Space.x2),
                child: Notice(text: _error, danger: true),
              ),
            Expanded(
              child: _manualMode
                  ? ListView(
                      padding: const EdgeInsets.fromLTRB(Space.page, Space.x2, Space.page, Space.x8),
                      children: [_buildDraftPreviewCard(s, c, t, online: online, needsDesktopNote: '')],
                    )
                  : _messages.isEmpty
                      ? ListView(
                          padding: const EdgeInsets.fromLTRB(Space.page, Space.x6, Space.page, Space.x4),
                          children: [
                            Center(
                              child: Container(
                                width: 56,
                                height: 56,
                                decoration: BoxDecoration(
                                  color: c.accentSoft,
                                  borderRadius: BorderRadius.circular(Radii.lg),
                                ),
                                alignment: Alignment.center,
                                child: NomiIcon(NomiIconData.sparkles, size: IconSizes.xl, color: c.accentText),
                              ),
                            ),
                            const SizedBox(height: Space.x3),
                            Text(s.botsCreateHeroTitle, style: t.title, textAlign: TextAlign.center),
                            const SizedBox(height: Space.x1_5),
                            Text(s.botsCreateHeroBody, style: t.footnote, textAlign: TextAlign.center),
                            const SizedBox(height: Space.x4),
                            Wrap(
                              spacing: Space.x2,
                              runSpacing: Space.x2,
                              alignment: WrapAlignment.center,
                              children: [
                                for (final chip in s.botsCreateStarterChips)
                                  ActionChip(
                                    key: Key('bot-create-chip-${chip.label}'),
                                    avatar: NomiIcon(NomiIconData.sparkles, size: IconSizes.xs, color: c.accentText),
                                    label: Text(chip.label),
                                    onPressed: online && !_drafting ? () => unawaited(_sendDraftMessage(chip.prompt)) : null,
                                  ),
                              ],
                            ),
                          ],
                        )
                      : ListView(
                          controller: _scroll,
                          padding: const EdgeInsets.fromLTRB(Space.page, Space.x2, Space.page, Space.x4),
                          children: [
                            for (final m in _messages) ...[
                              if (m.role == 'user')
                                Align(
                                  alignment: Alignment.centerRight,
                                  child: Container(
                                    constraints: BoxConstraints(maxWidth: MediaQuery.sizeOf(context).width * 0.78),
                                    padding: const EdgeInsets.symmetric(horizontal: Space.x3_5, vertical: Space.x2_5),
                                    decoration: BoxDecoration(
                                      color: c.bubble,
                                      borderRadius: BorderRadius.circular(Radii.lg),
                                    ),
                                    child: Text(m.content, style: t.body),
                                  ),
                                )
                              else ...[
                                Text(m.content, style: t.body),
                                if (m.draft != null) ...[
                                  const SizedBox(height: Space.x2_5),
                                  _buildDraftPreviewCard(
                                    s,
                                    c,
                                    t,
                                    online: online,
                                    needsDesktopNote: m.draft!.needsDesktopNote,
                                    description: m.draft!.description,
                                  ),
                                ],
                              ],
                              const SizedBox(height: Space.x3),
                            ],
                            if (_drafting)
                              Row(
                                children: [
                                  SizedBox(
                                    width: 14,
                                    height: 14,
                                    child: CircularProgressIndicator(strokeWidth: 2, color: c.accent),
                                  ),
                                  const SizedBox(width: Space.x2),
                                  Text(s.thinkingLabel, style: t.subhead.copyWith(color: c.textSecondary)),
                                ],
                              ),
                          ],
                        ),
            ),
            if (!_manualMode) _buildComposer(s, c, online),
          ],
        ),
      ),
    );
  }

  Future<void> _pickModel(S s) async {
    final chosen = await showModalBottomSheet<String>(
      context: context,
      backgroundColor: Colors.transparent,
      builder: (ctx) {
        final c = ctx.colors;
        final t = ctx.type;
        return Container(
          constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(ctx).height * 0.65),
          padding: const EdgeInsets.fromLTRB(Space.page, Space.x4, Space.page, Space.x6),
          decoration: BoxDecoration(
            color: c.surface,
            borderRadius: const BorderRadius.vertical(top: Radius.circular(Radii.lg)),
          ),
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(s.botsDraftModelLabel, style: t.headline),
                const SizedBox(height: Space.x2),
                ListTile(
                  title: Text(s.modelFollowDefault),
                  trailing: _modelRef.isEmpty ? NomiIcon(NomiIconData.check, color: c.accentText) : null,
                  onTap: () => Navigator.of(ctx).pop(''),
                ),
                for (final m in _models.take(20))
                  ListTile(
                    title: Text(m.displayLabel, maxLines: 1, overflow: TextOverflow.ellipsis),
                    subtitle: m.effectiveProviderName.isEmpty
                        ? null
                        : Text(m.effectiveProviderName, maxLines: 1, overflow: TextOverflow.ellipsis),
                    trailing: _modelRef == m.id ? NomiIcon(NomiIconData.check, color: c.accentText) : null,
                    onTap: () => Navigator.of(ctx).pop(m.id),
                  ),
              ],
            ),
          ),
        );
      },
    );
    if (chosen != null && mounted) setState(() => _modelRef = chosen);
  }

  Widget _buildDraftPreviewCard(
    S s,
    NomiColors c,
    NomiType t, {
    required bool online,
    required String needsDesktopNote,
    String description = '',
  }) {
    return AppCard(
      key: const Key('bot-draft-preview-card'),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              ValueListenableBuilder<TextEditingValue>(
                valueListenable: _nameCtrl,
                builder: (_, val, _) => BotAvatarWidget(seed: val.text, icon: _icon, size: 40),
              ),
              const SizedBox(width: Space.x2_5),
              Expanded(
                child: Text(s.botsDraftCardTitle, style: t.headline),
              ),
            ],
          ),
          const SizedBox(height: Space.x2_5),
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: Row(
              children: [
                for (final preset in _avatarPresets)
                  Padding(
                    padding: const EdgeInsets.only(right: Space.x2),
                    child: GestureDetector(
                      onTap: () => setState(() => _icon = preset),
                      child: Container(
                        padding: const EdgeInsets.all(2),
                        decoration: BoxDecoration(
                          borderRadius: BorderRadius.circular(12),
                          border: Border.all(
                            color: _icon == preset ? c.accent : Colors.transparent,
                            width: 1.5,
                          ),
                        ),
                        child: BotAvatarWidget(seed: preset, icon: preset, size: 30),
                      ),
                    ),
                  ),
              ],
            ),
          ),
          const SizedBox(height: Space.x2_5),
          TextField(
            key: const Key('bot-draft-name-input'),
            controller: _nameCtrl,
            decoration: InputDecoration(
              labelText: s.botsDraftNameLabel,
              filled: true,
              fillColor: c.surfaceMuted,
              border: OutlineInputBorder(
                borderRadius: BorderRadius.circular(Radii.sm),
                borderSide: BorderSide.none,
              ),
            ),
          ),
          const SizedBox(height: Space.x2),
          InkWell(
            onTap: () => setState(() => _promptExpanded = !_promptExpanded),
            child: Row(
              children: [
                Expanded(
                  child: Text(s.botsDraftPromptLabel, style: t.caption.copyWith(color: c.textSecondary, fontWeight: FontWeight.w600)),
                ),
                NomiIcon(
                  _promptExpanded ? NomiIconData.chevronUp : NomiIconData.chevronDown,
                  size: IconSizes.sm,
                  color: c.textSecondary,
                ),
              ],
            ),
          ),
          if (_promptExpanded || _manualMode) ...[
            const SizedBox(height: Space.x1_5),
            TextField(
              key: const Key('bot-draft-prompt-input'),
              controller: _promptCtrl,
              maxLines: 4,
              decoration: InputDecoration(
                filled: true,
                fillColor: c.surfaceMuted,
                border: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(Radii.sm),
                  borderSide: BorderSide.none,
                ),
              ),
            ),
          ] else if (_promptCtrl.text.isNotEmpty) ...[
            const SizedBox(height: Space.x1),
            Text(_promptCtrl.text, maxLines: 2, overflow: TextOverflow.ellipsis, style: t.footnote),
          ],
          if (_models.isNotEmpty) ...[
            const SizedBox(height: Space.x2),
            InkWell(
              key: const Key('bot-draft-model-picker'),
              onTap: () => unawaited(_pickModel(s)),
              borderRadius: BorderRadius.circular(Radii.sm),
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: Space.x3, vertical: Space.x2_5),
                decoration: BoxDecoration(
                  color: c.surfaceMuted,
                  borderRadius: BorderRadius.circular(Radii.sm),
                ),
                child: Row(
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            s.botsDraftModelLabel,
                            style: t.caption.copyWith(color: c.textSecondary, fontWeight: FontWeight.w600),
                          ),
                          const SizedBox(height: 2),
                          Text(
                            _modelRef.isEmpty
                                ? s.modelFollowDefault
                                : (_models.where((m) => m.id == _modelRef).firstOrNull?.displayLabel ?? _modelRef),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: t.rowTitle,
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(width: Space.x2),
                    NomiIcon(NomiIconData.chevronDown, size: IconSizes.sm, color: c.textSecondary),
                  ],
                ),
              ),
            ),
          ],
          if (needsDesktopNote.isNotEmpty) ...[
            const SizedBox(height: Space.x2_5),
            Notice(text: needsDesktopNote, icon: NomiIconData.infoCircle),
          ],
          const SizedBox(height: Space.x2_5),
          Text(s.botsDraftFooterNote, style: t.caption.copyWith(color: c.textTertiary)),
          const SizedBox(height: Space.x2_5),
          ListenableBuilder(
            listenable: Listenable.merge([_nameCtrl, _promptCtrl]),
            builder: (_, _) {
              final canCreate =
                  online && !_creating && _nameCtrl.text.trim().isNotEmpty && _promptCtrl.text.trim().isNotEmpty;
              return FilledButton(
                key: const Key('bot-draft-create-submit'),
                onPressed: canCreate ? () => unawaited(_createBot(description: description)) : null,
                child: _creating
                    ? SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2, color: c.onAccent))
                    : Text(s.botsDraftSubmit),
              );
            },
          ),
        ],
      ),
    );
  }

  Widget _buildComposer(S s, NomiColors c, bool online) {
    final listening = _speech?.listening == true;
    return SafeArea(
      top: false,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(Space.page, Space.x1, Space.page, Space.x2_5),
        child: Container(
          padding: const EdgeInsets.fromLTRB(Space.x3_5, Space.x1, Space.x1_5, Space.x1),
          decoration: BoxDecoration(
            color: c.surface,
            borderRadius: BorderRadius.circular(Radii.xl),
            border: Border.all(color: c.cardBorder, width: 0.9),
            boxShadow: c.cardShadow,
          ),
          child: Row(
            children: [
              Expanded(
                child: TextField(
                  key: const Key('bot-create-input'),
                  controller: _inputCtrl,
                  enabled: online && !_drafting,
                  minLines: 1,
                  maxLines: 4,
                  textInputAction: TextInputAction.send,
                  onSubmitted: (_) => unawaited(_sendDraftMessage()),
                  decoration: InputDecoration(
                    hintText: s.botsCreateInputHint,
                    border: InputBorder.none,
                    isDense: true,
                  ),
                ),
              ),
              IconButton(
                key: const Key('bot-create-mic'),
                onPressed: online && !_drafting ? () => unawaited(_toggleVoice()) : null,
                icon: NomiIcon(
                  NomiIconData.microphone,
                  size: IconSizes.md,
                  color: listening ? c.accent : c.textSecondary,
                ),
              ),
              ValueListenableBuilder<TextEditingValue>(
                valueListenable: _inputCtrl,
                builder: (_, val, _) {
                  final canSend = online && !_drafting && val.text.trim().isNotEmpty;
                  return IconButton(
                    key: const Key('bot-create-send'),
                    onPressed: canSend ? () => unawaited(_sendDraftMessage()) : null,
                    style: IconButton.styleFrom(
                      backgroundColor: canSend ? c.accent : c.surfaceMuted,
                      foregroundColor: canSend ? c.onAccent : c.textTertiary,
                    ),
                    icon: NomiIcon(
                      NomiIconData.send,
                      size: IconSizes.sm,
                      color: canSend ? c.onAccent : c.textTertiary,
                    ),
                  );
                },
              ),
            ],
          ),
        ),
      ),
    );
  }
}
