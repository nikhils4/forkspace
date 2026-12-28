package com.nikhils4.forkspace

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonObject
import java.util.UUID

// What the Mac sends, the same as the iPhone's Models.swift. Everything past the ids is optional:
// an older Mac sends less, and the app shows what it has. Lists decode item by item, so one odd
// item is skipped, not the whole list.

val Wire = Json { ignoreUnknownKeys = true; coerceInputValues = true; explicitNulls = false; isLenient = true; encodeDefaults = true }

/** A list that keeps the items it can read and skips the rest. */
open class Lossy<T>(private val item: KSerializer<T>) : KSerializer<List<T>> {
    private val list = ListSerializer(item)
    override val descriptor: SerialDescriptor = list.descriptor
    override fun serialize(encoder: Encoder, value: List<T>) = list.serialize(encoder, value)
    override fun deserialize(decoder: Decoder): List<T> {
        val d = decoder as? JsonDecoder ?: return list.deserialize(decoder)
        val arr = d.decodeJsonElement() as? JsonArray ?: return emptyList()
        return arr.mapNotNull { runCatching { d.json.decodeFromJsonElement(item, it) }.getOrNull() }
    }
}

object LossyTodos : Lossy<Todo>(Todo.serializer())
object LossyItems : Lossy<Item>(Item.serializer())
object LossySideQs : Lossy<SideQ>(SideQ.serializer())
object LossySteps : Lossy<Step>(Step.serializer())
object LossyQueued : Lossy<Queued>(Queued.serializer())
object LossyPlan : Lossy<PlanItem>(PlanItem.serializer())
object LossyPrItems : Lossy<PrItem>(PrItem.serializer())
object LossyRepeats : Lossy<RepeatTask>(RepeatTask.serializer())
object LossyProjects : Lossy<Project>(Project.serializer())
object LossyAgents : Lossy<Agent>(Agent.serializer())
object LossyRounds : Lossy<Round>(Round.serializer())
object LossyEvidence : Lossy<Evidence>(Evidence.serializer())

@Serializable
data class Todo(
    val id: String,
    val text: String = "",
    /** doing, todo, backlog or done */
    val status: String = "todo",
    val priority: Int? = null,
    val at: Double? = null,
)

@Serializable
data class Project(
    val id: String,
    val name: String = "Project",
    val path: String? = null,
    val git: Boolean? = null,
    val permissionMode: String? = null,
    val model: String? = null,
    val effort: String? = null,
    val team: Boolean? = null,
    val autoFix: Boolean? = null,
    val protectedBranches: List<String>? = null,
    @Serializable(with = LossyTodos::class) val todos: List<Todo>? = null,
    /** The Home agent's project (first in the list). */
    val home: Boolean? = null,
    /** Where this project's app runs on the Mac ("localhost:3000"), when the Mac lets the phone open it. */
    val app: String? = null,
    /** Where the app starts when its address has a path ("/admin/"). */
    val appHome: String? = null,
    /** New agents start in Plan (Forkspace 0.209). */
    val planFirst: Boolean? = null,
    /** The project's Run buttons, when the Mac lets this phone run commands (Forkspace 0.209). */
    val runScripts: List<RunScript>? = null,
)

/** A named command from the project's settings on the Mac: Dev, Test. */
@Serializable data class RunScript(val name: String, val cmd: String)

@Serializable
data class PrSummary(
    val number: Int,
    val url: String,
    val state: String? = null,
    val draft: Boolean? = null,
    val failing: Int? = null,
    val pending: Int? = null,
    val passing: Int? = null,
    val comments: Int? = null,
    val conflicts: Boolean? = null,
    val changes: Boolean? = null,
    /** The agent stopped chasing it (Forkspace 0.145): over to you, and why. */
    val need: String? = null,
) {
    /** Failing, conflicting, or handed back to you. */
    val bad: Boolean get() = (failing ?: 0) > 0 || conflicts == true || need != null
    val label: String
        get() = when {
            need != null && state == "OPEN" -> "Needs you"
            state == "MERGED" -> "Merged"
            state == "CLOSED" -> "Closed"
            conflicts == true -> "Conflicts"
            (failing ?: 0) > 0 -> "${failing ?: 0} failing"
            (pending ?: 0) > 0 -> "Checks running"
            changes == true -> "Changes asked"
            draft == true -> "Draft"
            else -> "Open"
        }
}

/** One of an agent's pull requests, in the Mac's own words (Forkspace 0.175). */
@Serializable
data class PrLine(
    val number: Int,
    val title: String? = null,
    val url: String,
    val label: String,
    /** Its colour: done (merged), ok, bad, warn, fix, run. Nothing: grey. */
    val kind: String? = null,
    val working: Boolean? = null,
    /** The line its own chat is on, once it has one. */
    val branch: String? = null,
    /** It asks for your OK in its own chat. */
    val waits: Boolean? = null,
    /** The question for you, and what the agent would do. */
    val need: String? = null,
    val suggest: String? = null,
    /** Each comment: what was said, the fix, and what it will do once you say yes (Forkspace 0.187). */
    val points: List<PrPoint>? = null,
    /** The fix is done on the Mac: you push it. */
    val push: Boolean? = null,
    /** With push: the commands it left for you to run (Forkspace 0.220). */
    val commands: List<String>? = null,
    /** What git on the Mac says isn't on GitHub yet: commits not pushed, files not committed. */
    val local: PrLocal? = null,
    /** What moves it on: your answer, or sending it to the agent again ("fix"). */
    val how: String? = null,
)

/** What git says is on the Mac and not on GitHub. */
@Serializable data class PrLocal(val ahead: Int = 0, val dirty: Int = 0)

/** One comment on a pull request, for you to decide on. */
@Serializable data class PrPoint(val said: String, val fix: String? = null, val plan: String? = null)

/** A step Forkspace started by itself from what's on GitHub: what came in, without the instructions around it. */
@Serializable data class AutoStep(val title: String, val lines: List<String> = emptyList())

@Serializable data class Kept(val mode: String, val commit: String? = null, val files: Int? = null)

/** A quick look at what an agent is asking, so you can answer from a list. */
@Serializable
data class Ask(
    val step: String,
    val requestId: String,
    val tool: String,
    val what: String? = null,
    val canAlways: Boolean? = null,
    val question: Boolean? = null,
    /** Which of its chats asks ("PR #12"), when it isn't the main one (Forkspace 0.177). */
    val branch: String? = null,
    val label: String? = null,
)

@Serializable data class SubRun(val what: String, val tools: Int? = null, val start: Double? = null)

@Serializable
data class Agent(
    val id: String,
    val tip: String? = null,
    val project: String,
    val title: String,
    /** needs, working, failed, ready or done */
    val stage: String,
    val at: Double,
    val startedAt: Double? = null,
    val steps: Int? = null,
    val last: String = "",
    val cost: Double? = null,
    val files: Int? = null,
    val add: Int? = null,
    val del: Int? = null,
    val gitBranch: String? = null,
    /** The team's stage when it runs as a team; "next" when the next message starts one. */
    val team: String? = null,
    val pr: PrSummary? = null,
    /** Every pull request it opened, oldest first (Forkspace 0.175). The oldest merged ones are only counted. */
    val prs: List<PrLine>? = null,
    val morePrs: Int? = null,
    val kept: Kept? = null,
    val discarded: Boolean? = null,
    /** Finished because its pull request was merged or closed, not marked done. You can still reply. */
    val closedBy: String? = null,
    val memo: String? = null,
    val subs: List<SubRun>? = null,
    val ask: Ask? = null,
    /** You moved it to Active or Idle yourself (Forkspace 0.161). */
    val shelf: Shelf? = null,
    /** One of its pull requests is open, on any of its branches. */
    val openPr: Boolean? = null,
    /** Only a repeating task's quiet run did something: no news, and it stays where it is in the list. */
    val quiet: Boolean? = null,
) {
    /** Working or waiting on you: it can't be put away until it's done. */
    val held: Boolean get() = stage == "working" || stage == "needs"
    /** Active or idle, the desktop's rule (isActive in shared/stage.ts): it stays Active until you put
     * it away. Finishing, a merged pull request or quiet hours never move it. */
    val active: Boolean get() = when {
        (held && !(quiet == true && stage == "working")) || shelf?.to == "active" -> true
        shelf?.to == "idle" && at <= shelf.at -> false
        else -> true
    }
    val live: Boolean get() = stage != "done"
    /** Can you still send it a message? Marked done or discarded, no; merged or closed PR, yes. */
    val open: Boolean get() = live || closedBy != null
    /** What to show, like the desktop: Ready only until you open it after it finished, then Idle. */
    val state: String get() = if (stage == "ready" && id !in Seen.unseen) "idle" else stage
    val startedMs: Long get() = (startedAt ?: at).toLong()
    val atMs: Long get() = at.toLong()
}

@Serializable data class Shelf(val to: String, val at: Double)

@Serializable data class Edit(val old: String, val new: String)

@Serializable
data class SubAgent(
    val state: String? = null,
    val task: String? = null,
    val now: String? = null,
    val tools: Int? = null,
    val report: String? = null,
    val ms: Double? = null,
)

@Serializable data class CardLearn(val mark: String? = null, val again: String? = null)

@Serializable
data class Item(
    /** said, you, think or tool */
    val k: String,
    val id: String? = null,
    val text: String? = null,
    val name: String? = null,
    val what: String? = null,
    /** The whole command, when `what` was cut short (Forkspace 0.185). */
    val cmd: String? = null,
    val err: Boolean? = null,
    val open: Boolean? = null,
    val out: String? = null,
    val edit: Edit? = null,
    val sub: SubAgent? = null,
    /** A Mac on Forkspace 0.123 marks what a step changed with a "changed" item. */
    val files: Int? = null,
    val add: Int? = null,
    val del: Int? = null,
    /** A live note from the agent (Forkspace 0.144): why, concept, decision or look. */
    val nk: String? = null,
    val concept: String? = null,
    /** A live diagram from the agent (Forkspace 0.152). Unreadable ones are left out, never the whole item. */
    @Serializable(with = LossyDiagram::class) val dg: Diagram? = null,
    /** Whether you got that card, and the other explanation you asked for (Forkspace 0.164). */
    val learn: CardLearn? = null,
    /** Screenshots this call took or images it read, fetched one by one with the "shot" op. */
    val shots: List<String>? = null,
    /** What a command is for, in plain words (Forkspace 0.209). */
    val desc: String? = null,
    /** An agent's own review: what it looks at hardest, and the repo when it's another one (0.209). */
    val focus: String? = null,
    val where: String? = null,
) {
    /** A shell command or an agent's own review: shown on its own, with its output as it runs. */
    val isCommand: Boolean get() = name == "Bash" || (name ?: "").endsWith("review_changes")
}

/** A live diagram: a call flow, a data model, the files by layer, a request on the wire, or a sequence.
 * Same shape as Diagram in the Mac's shared/types.ts. */
@Serializable
data class Diagram(
    val kind: String,
    val title: String,
    val why: String,
    val instead: String? = null,
    @Serializable(with = LossyDgSteps::class) val steps: List<DgStep> = emptyList(),
    @Serializable(with = LossyDgEntities::class) val entities: List<DgEntity> = emptyList(),
    @Serializable(with = LossyDgFiles::class) val files: List<DgFile> = emptyList(),
    @Serializable(with = LossyDgLinks::class) val links: List<DgLink> = emptyList(),
    val request: DgRequest? = null,
    val actors: List<String> = emptyList(),
    @Serializable(with = LossyDgMessages::class) val messages: List<DgMessage> = emptyList(),
    // Learning cards (Forkspace 0.164).
    val remember: String? = null,
    @Serializable(with = LossyDgHow::class) val how: List<DgHow> = emptyList(),
    val breaks: String? = null,
    val check: DgCheck? = null,
    @Serializable(with = LossyDgStates::class) val states: List<DgState> = emptyList(),
    @Serializable(with = LossyDgMoves::class) val moves: List<DgMove> = emptyList(),
) {
    /** Kinds this app knows how to draw, with enough in them to draw. */
    val drawable: Boolean get() = when (kind) {
        "flow" -> steps.size >= 2
        "model" -> entities.isNotEmpty()
        "files" -> files.isNotEmpty()
        "request" -> request != null
        "sequence" -> actors.size >= 2 && messages.isNotEmpty()
        "states" -> states.size >= 2 && moves.isNotEmpty()
        else -> false
    }
}
@Serializable data class DgStep(val label: String, val file: String? = null, val symbol: String? = null, val mark: String? = null, val note: String? = null, val via: String? = null, val `else`: DgExit? = null)
@Serializable data class DgExit(val `when`: String = "", val then: String = "")
@Serializable data class DgHow(val text: String, val file: String? = null, val symbol: String? = null)
@Serializable data class DgCheck(val q: String = "", val a: String = "")
@Serializable data class DgState(val name: String, val mark: String? = null, val note: String? = null)
@Serializable data class DgMove(val from: String, val to: String, val `when`: String = "", val mark: String? = null)
@Serializable data class DgField(val name: String, val type: String? = null, val mark: String? = null, val note: String? = null)
@Serializable data class DgEntity(val name: String, val file: String? = null, val symbol: String? = null, val mark: String? = null, val note: String? = null, @Serializable(with = LossyDgFields::class) val fields: List<DgField> = emptyList(), @Serializable(with = LossyDgLinks2::class) val links: List<DgEntityLink> = emptyList())
@Serializable data class DgEntityLink(val to: String, val label: String? = null)
@Serializable data class DgFile(val path: String, val layer: String = "logic", val mark: String? = null, val role: String? = null)
@Serializable data class DgLink(val from: String, val to: String, val label: String? = null)
@Serializable data class DgHeader(val name: String, val value: String? = null, val side: String = "request", val why: String? = null)
@Serializable data class DgResponse(val status: Int = 200, val `when`: String = "", val shape: String? = null)
@Serializable
data class DgRequest(
    val method: String = "GET",
    val path: String = "",
    val file: String? = null,
    val symbol: String? = null,
    val auth: String? = null,
    @Serializable(with = LossyDgHeaders::class) val headers: List<DgHeader> = emptyList(),
    @Serializable(with = LossyDgFields::class) val body: List<DgField> = emptyList(),
    @Serializable(with = LossyDgResponses::class) val responses: List<DgResponse> = emptyList(),
)
@Serializable data class DgMessage(val from: String, val to: String, val label: String, val note: String? = null)

object LossyDgSteps : Lossy<DgStep>(DgStep.serializer())
object LossyDgHow : Lossy<DgHow>(DgHow.serializer())
object LossyDgStates : Lossy<DgState>(DgState.serializer())
object LossyDgMoves : Lossy<DgMove>(DgMove.serializer())
object LossyDgEntities : Lossy<DgEntity>(DgEntity.serializer())
object LossyDgFiles : Lossy<DgFile>(DgFile.serializer())
object LossyDgLinks : Lossy<DgLink>(DgLink.serializer())
object LossyDgLinks2 : Lossy<DgEntityLink>(DgEntityLink.serializer())
object LossyDgFields : Lossy<DgField>(DgField.serializer())
object LossyDgHeaders : Lossy<DgHeader>(DgHeader.serializer())
object LossyDgResponses : Lossy<DgResponse>(DgResponse.serializer())
object LossyDgMessages : Lossy<DgMessage>(DgMessage.serializer())

/** A diagram if it can be read and drawn; otherwise null, and the item shows as a plain tool row. */
object LossyDiagram : KSerializer<Diagram?> {
    override val descriptor: SerialDescriptor = Diagram.serializer().descriptor
    override fun serialize(encoder: Encoder, value: Diagram?) { if (value != null) Diagram.serializer().serialize(encoder, value) else @OptIn(kotlinx.serialization.ExperimentalSerializationApi::class) encoder.encodeNull() }
    override fun deserialize(decoder: Decoder): Diagram? {
        val d = decoder as? JsonDecoder ?: return null
        val el = d.decodeJsonElement()
        return runCatching { d.json.decodeFromJsonElement(Diagram.serializer(), el) }.getOrNull()?.takeIf { it.drawable }
    }
}

@Serializable data class DiffStat(val files: Int, val add: Int, val del: Int)

@Serializable
data class Step(
    val id: String,
    val prompt: String = "",
    val status: String = "done",
    val at: Double = 0.0,
    val ms: Double? = null,
    val cost: Double? = null,
    val error: String? = null,
    /** The model that ran out of usage, when that is why it failed. */
    val outOf: String? = null,
    /** Claude Code is logged out on the Mac, so it stopped (Forkspace 0.186). */
    val loggedOut: Boolean? = null,
    val diff: DiffStat? = null,
    val role: String? = null,
    /** Started by Forkspace from what's on GitHub (0.175). */
    val auto: AutoStep? = null,
    /** Forkspace started it (a GitHub fix, the review's findings), not you (0.199). */
    val started: Boolean? = null,
    @Serializable(with = LossyItems::class) val items: List<Item> = emptyList(),
    /** Side questions about this step's answer. */
    @Serializable(with = LossySideQs::class) val asides: List<SideQ> = emptyList(),
    /** Tool calls the Mac left out because the step is so long (Forkspace 0.177). What was said is always here. */
    val hidden: Int? = null,
    /** The AI service is busy and it's trying again, in words. */
    val slow: String? = null,
    /** Plan first (Forkspace 0.209): "plan" only planned, "build" built an approved plan. */
    val plan: String? = null,
    /** A finished plan, still the newest in its chat: Build it and Change plan show under it. */
    val buildable: Boolean? = null,
)

/** Forkspace's own review of a chat's latest change, under the step it read (Forkspace 0.209). */
@Serializable
data class StepReview(
    val step: String,
    /** checking, clean, fixing, found, settled, failed, skipped */
    val stage: String,
    /** Newer steps came after it. */
    val later: Boolean? = null,
    val rounds: Int? = null,
    val found: List<String>? = null,
    val minor: List<String>? = null,
    val note: String? = null,
    val at: Double? = null,
    val trail: ReviewTrail? = null,
)

/** The review in the open: the files, where it is, what its reviewers opened and ran, what they raised. */
@Serializable
data class ReviewTrail(
    val files: List<String> = emptyList(),
    val stage: String? = null,
    @Serializable(with = LossyPeeks::class) val looks: List<Peek> = emptyList(),
    val lookCount: Int? = null,
    val thought: String? = null,
    val raised: List<Raised>? = null,
    val kept: Int? = null,
) {
    @Serializable data class Peek(val who: String? = null, val tool: String, val what: String, val at: Double? = null)
    @Serializable data class Raised(val what: String, val where: String? = null, val severity: String? = null)
}
object LossyPeeks : Lossy<ReviewTrail.Peek>(ReviewTrail.Peek.serializer())

/** A timer or an alarm, kept and rung by the Mac (Forkspace 0.209). */
@Serializable
data class Clock(
    val id: String,
    /** timer or alarm */
    val kind: String,
    val label: String? = null,
    /** When it rings (ms). */
    val at: Double,
    /** A timer's whole length (ms). */
    val len: Double? = null,
    /** A paused timer: what's left (ms). */
    val paused: Double? = null,
    val daily: Boolean? = null,
    /** It rang at this time and waits for you to stop it. */
    val rang: Double? = null,
)
object LossyClocks : Lossy<Clock>(Clock.serializer())

/** Where the weather is for. Only this goes to the weather service, from the Mac. */
@Serializable data class WeatherPlace(val name: String, val lat: Double, val lon: Double, val units: String = "c")

/** The weather now, in words and as a picture (Forkspace 0.209). */
@Serializable
data class WeatherNow(
    val place: String? = null,
    val units: String? = null,
    val temp: Int,
    val feels: Int? = null,
    val high: Int? = null,
    val low: Int? = null,
    val label: String? = null,
    /** sun, moon, cloud, fog, rain, snow, storm */
    val scene: String? = null,
    val at: Double? = null,
)

@Serializable data class SideAsk(val requestId: String, val tool: String, val what: String? = null, val canAlways: Boolean? = null)

/** A side question about part of a step's answer, and its answer. Never part of the thread. */
@Serializable
data class SideQ(
    val id: String,
    val quote: String = "",
    val root: String? = null,
    val question: String = "",
    val answer: String = "",
    val at: Double? = null,
    val busy: Boolean? = null,
    val doing: String? = null,
    val error: String? = null,
    val pending: SideAsk? = null,
)

@Serializable data class QOption(val label: String, val description: String? = null)
@Serializable data class Question(val question: String, val header: String? = null, val multi: Boolean? = null, val options: List<QOption> = emptyList())

@Serializable
data class Pending(
    val step: String,
    val requestId: String,
    val tool: String,
    val what: String = "",
    val why: String? = null,
    val does: String? = null,
    val risk: String? = null,
    val canAlways: Boolean? = null,
    val edit: Edit? = null,
    val questions: List<Question>? = null,
)

@Serializable data class Queued(val id: String, val text: String)
@Serializable data class PlanItem(val text: String, val status: String)

@Serializable data class TeamCheckLine(val cmd: String, val ok: Boolean, val skipped: String? = null)
@Serializable
data class Finding(val what: String, val where: String? = null, val severity: String = "minor", val sure: String = "", val inScope: Boolean = true)
@Serializable
data class Round(
    val n: Int,
    val verdict: String? = null,
    val summary: String? = null,
    val busy: String? = null,
    val error: String? = null,
    val checks: List<TeamCheckLine> = emptyList(),
    val findings: List<Finding> = emptyList(),
)
@Serializable data class BriefCheck(val id: String, val text: String)
@Serializable data class BriefPart(val id: String, val title: String)
@Serializable
data class Brief(
    val goal: String = "",
    val approach: List<String> = emptyList(),
    val checks: List<BriefCheck> = emptyList(),
    val outOfScope: List<String> = emptyList(),
    val questions: List<String> = emptyList(),
    val parts: List<BriefPart>? = null,
)
@Serializable data class Evidence(val id: String, val status: String, val proof: String = "")
@Serializable
data class Team(
    val stage: String = "building",
    val note: String? = null,
    val maxRounds: Int? = null,
    val brief: Brief? = null,
    @Serializable(with = LossyRounds::class) val rounds: List<Round> = emptyList(),
    @Serializable(with = LossyEvidence::class) val evidence: List<Evidence>? = null,
    /** Steps only you can do; the team waits until you reply or carry on. */
    val handoff: Handoff? = null,
) {
    @Serializable data class Handoff(val why: String? = null, val `do`: List<String>? = null)
}

@Serializable
data class PrItem(
    val kind: String,
    val title: String,
    val body: String? = null,
    val path: String? = null,
    val line: Int? = null,
    val who: String? = null,
    val url: String? = null,
)

/** One command that ran in an agent's shells (the desktop's run log). */
@Serializable data class RunLog(val cmd: String, val at: Double, val state: String, val code: Int? = null)

@Serializable
data class Detail(
    val agent: Agent,
    val earlier: Int? = null,
    @Serializable(with = LossySteps::class) val steps: List<Step> = emptyList(),
    /** What this chat asks you. Another chat's question is in `pendingElsewhere`, never here. */
    val pending: Pending? = null,
    @Serializable(with = LossyQueued::class) val queued: List<Queued> = emptyList(),
    @Serializable(with = LossyPlan::class) val plan: List<PlanItem> = emptyList(),
    val team: Team? = null,
    @Serializable(with = LossyPrItems::class) val prItems: List<PrItem> = emptyList(),
    val canKeep: Boolean? = null,
    /** The line you're on, and every line this agent has when it has more than one. */
    val branch: String? = null,
    val branches: List<BranchLine>? = null,
    /** Team mode for this tab: on (now or for the next message), and who reviews. */
    val teamTab: TeamTab? = null,
    /** What ran in this agent's shells, from anywhere. */
    val runs: List<RunLog>? = null,
    /** Another chat of this agent waits for you, and this one doesn't (Forkspace 0.177). */
    val pendingElsewhere: Elsewhere? = null,
    /** This chat is at work or waiting for you, whatever the agent's other chats do. null: an older Mac. */
    val busy: Boolean? = null,
    /** Plan is offered in this chat's message box (Forkspace 0.209). */
    val canPlan: Boolean? = null,
    /** Forkspace's review of this chat's latest change (Forkspace 0.209). */
    val review: StepReview? = null,
) {
    @Serializable data class Elsewhere(val branch: String, val label: String)
    @Serializable data class BranchLine(val id: String, val label: String, val from: String? = null, val at: Double? = null, val busy: Boolean? = null)
    @Serializable data class TeamTab(val on: Boolean? = null, val reviewer: String? = null)

    companion object {
        /** Reads a detail, including the flat item list a Mac on Forkspace 0.123 sends. */
        fun parse(el: JsonElement): Detail? {
            val d = runCatching { Wire.decodeFromJsonElement(serializer(), el) }
                .onFailure { android.util.Log.w("Forkspace", "Couldn't read an agent's page", it) }.getOrNull() ?: return null
            if (d.steps.isNotEmpty()) return d
            val items = (el as? JsonObject)?.get("items") ?: return d
            val list = runCatching { Wire.decodeFromJsonElement(LossyItems, items) }.getOrDefault(emptyList())
            val step = Step(id = d.agent.id, status = if (d.agent.stage == "working") "running" else "done", at = d.agent.at, items = list)
            var agent = d.agent
            if (agent.files == null) {
                val changed = list.filter { it.k == "changed" }
                val files = changed.sumOf { it.files ?: 0 }
                if (files > 0) agent = agent.copy(files = files, add = changed.sumOf { it.add ?: 0 }, del = changed.sumOf { it.del ?: 0 })
            }
            return d.copy(agent = agent, steps = listOf(step))
        }
    }
}

@Serializable
data class Snapshot(
    val proto: Int = 1,
    val mac: String,
    val showCode: Boolean? = null,
    val allowRun: Boolean? = null,
    @Serializable(with = LossyProjects::class) val projects: List<Project> = emptyList(),
    @Serializable(with = LossyAgents::class) val agents: List<Agent> = emptyList(),
    @Serializable(with = LossyAgents::class) val history: List<Agent>? = null,
    /** null: this Mac is older than repeating tasks. */
    @Serializable(with = LossyRepeats::class) val repeats: List<RepeatTask>? = null,
    /** What this Mac understands (Forkspace 0.177): line, todos, history. */
    val can: List<String>? = null,
    /** Finished agents it has beyond the ones in `history`. */
    val historyMore: Int? = null,
    /** Timers and alarms, and where the weather is for (Forkspace 0.209). */
    @Serializable(with = LossyClocks::class) val clocks: List<Clock>? = null,
    val weatherPlace: WeatherPlace? = null,
)

/** A change as the Mac sends it. Too big: every file is still listed, the biggest ones cut short. */
@Serializable
data class DiffText(
    val diff: String,
    val cut: Boolean? = null,
    /** The files cut short, with what they really add and remove. */
    val cutFiles: List<CutFile>? = null,
    /** Files that aren't listed at all (only with thousands of them). */
    val moreFiles: Int? = null,
) {
    @Serializable data class CutFile(val path: String, val add: Int = 0, val del: Int = 0)
}

/** A task the Mac runs by itself (Forkspace 0.162). `when` and `status` are the Mac's own words. */
@Serializable
data class RepeatTask(
    val id: String,
    val project: String,
    val agent: String? = null,
    val prompt: String,
    val every: Int? = null,
    val time: String? = null,
    val days: List<Int>? = null,
    val fresh: Boolean? = null,
    val notify: Boolean,
    val on: Boolean,
    @kotlinx.serialization.SerialName("when") val whenText: String = "",
    val status: String = "",
    val failed: Boolean? = null,
)

/** A command's terminal on the Mac, as the phone last saw it. */
@Serializable
data class RunPeek(
    val gone: Boolean? = null,
    val busy: Boolean? = null,
    val running: String? = null,
    val exited: Int? = null,
    val finished: Int? = null,
    val lastExit: Int? = null,
    val out: String? = null,
    /** Command by command, from a Mac on 0.185. */
    val blocks: List<TermBlock>? = null,
    val before: String? = null,
)

/** One command in a terminal and what it printed. No exit code while it runs. */
@Serializable
data class TermBlock(val cmd: String, val out: String, val exit: Int? = null)

/** A terminal of the agent's project on the Mac: its own, another agent's, or one opened on the Mac. */
@Serializable
data class TermItem(
    val id: String,
    val label: String,
    val mine: Boolean? = null,
    val busy: Boolean? = null,
    val running: String? = null,
    val exited: Int? = null,
    val lastExit: Int? = null,
    val cmd: String? = null,
    val at: Double? = null,
)

@Serializable
data class ModelChoice(val value: String, val name: String, val description: String? = null, val efforts: List<String>? = null) {
    val id: String get() = value
}

/** Something that happened, for the activity sidebar. */
data class Activity(
    val agent: String,
    val title: String,
    val project: String,
    val stage: String,
    val text: String,
    val at: Long,
    val id: String = UUID.randomUUID().toString(),
)

/** Agents that finished since you last opened them, the desktop's Ready. Kept on this phone. */
object Seen {
    private var prefs: android.content.SharedPreferences? = null
    var unseen: Set<String> by mutableStateOf(emptySet())
        private set

    fun init(ctx: Context) {
        prefs = ctx.getSharedPreferences("seen", Context.MODE_PRIVATE)
        unseen = prefs?.getStringSet("unseen", emptySet())?.toSet() ?: emptySet()
        times = prefs?.getStringSet("seenAt", emptySet()).orEmpty().mapNotNull { e -> e.substringAfterLast(' ').toDoubleOrNull()?.let { e.substringBeforeLast(' ') to it } }.toMap()
    }
    fun mark(id: String) { if (id !in unseen) { unseen = unseen + id; save() } }
    /** When you first opened each finished agent, kept for two days. */
    var times: Map<String, Double> by mutableStateOf(emptyMap())
        private set
    fun clear(id: String) {
        if (id !in unseen) return
        unseen = unseen - id
        val now = System.currentTimeMillis().toDouble()
        times = times.filterValues { now - it < 2 * 86_400_000 } + (id to now)
        prefs?.edit()?.putStringSet("seenAt", times.map { "${it.key} ${it.value}" }.toSet())?.apply()
        save()
    }
    private fun save() { prefs?.edit()?.putStringSet("unseen", unseen)?.apply() }
}

/** A photo or file sent up to the Mac before the message that uses it. */
@Serializable
data class Attachment(val id: String, val name: String, val kind: String, val size: Int) {
    val dict: Map<String, Any?> get() = mapOf("id" to id, "name" to name, "kind" to kind, "size" to size)
}

/** "Walk me through it": a change as a guided tour of its code, one stop at a time (Forkspace 0.179). */
@Serializable
data class Tour(
    val title: String = "",
    val intro: String = "",
    val stops: List<Stop> = emptyList(),
    val skipped: List<Skip> = emptyList(),
    val left: List<Left>? = null,
) {
    @Serializable data class Stop(
        val title: String = "",
        val file: String = "",
        val from: Int = 0,
        val to: Int = 0,
        val code: List<String> = emptyList(),
        val added: List<Int> = emptyList(),
        val say: String = "",
        val notice: String? = null,
        val check: Check? = null,
    )
    @Serializable data class Check(val q: String = "", val a: String = "")
    @Serializable data class Skip(val file: String = "", val why: String = "")
    @Serializable data class Left(val file: String = "", val part: Boolean? = null)
}

/** What Explain wrote: where an agent stands, or what a change or a file does. */
@Serializable
data class Explained(
    val scope: String = "",
    val asked: String? = null,
    val done: List<String>? = null,
    val now: String? = null,
    val needs: String? = null,
    val summary: String? = null,
    val parts: List<Part>? = null,
    val points: List<String>? = null,
    @Serializable(with = LookAtList::class) val look: List<LookAt>? = null,
) {
    @Serializable data class Part(val title: String, val what: String, val files: List<String>? = null)
    /** A file to look at: an object for a whole change, plain text for one file. */
    @Serializable data class LookAt(val file: String? = null, val note: String = "")
}

object LookAtList : KSerializer<List<Explained.LookAt>> {
    private val list = ListSerializer(Explained.LookAt.serializer())
    override val descriptor: SerialDescriptor = list.descriptor
    override fun serialize(encoder: Encoder, value: List<Explained.LookAt>) = list.serialize(encoder, value)
    override fun deserialize(decoder: Decoder): List<Explained.LookAt> {
        val arr = (decoder as JsonDecoder).decodeJsonElement() as? JsonArray ?: return emptyList()
        return arr.mapNotNull { e ->
            when (e) {
                is JsonPrimitive -> e.contentOrNull?.let { Explained.LookAt(null, it) }
                is JsonObject -> Explained.LookAt((e["file"] as? JsonPrimitive)?.contentOrNull, (e["note"] as? JsonPrimitive)?.contentOrNull ?: "")
                else -> null
            }
        }
    }
}

@Serializable
data class MacUpdate(
    val channel: String? = null,
    val version: String = "",
    val releases: List<Release>? = null,
    val restartPending: Boolean? = null,
    val conflicts: List<String>? = null,
    val error: String? = null,
) {
    @Serializable data class Release(val version: String, val `when`: String? = null, val notes: List<String>? = null)
}

/** The cloud server the Mac set up: its version, and the Mac's (it updates to that). */
@Serializable
data class CloudServer(
    val ready: Boolean = false,
    val version: String? = null,
    val mine: String? = null,
    val busy: Boolean? = null,
    val step: String? = null,
    val error: String? = null,
) {
    val behind: Boolean get() = ready && mine != null && version != mine
}

fun JsonElement.objOrNull(): JsonObject? = runCatching { jsonObject }.getOrNull()

/** Forkspace 0.147 keeps one to-do list for all projects, so every project carries the same one. An older Mac has a list per project. */
val List<Project>.sharedTodos: Boolean get() = map { p -> (p.todos ?: emptyList()).joinToString(",") { it.id } }.toSet().size <= 1

/** What the phone calls the machine it's paired with: a Mac, or a server for a cloud copy.
 * The machine says which in its snapshot ("cloud" in can). */
object Machine {
    var cloud by mutableStateOf(false)
    val noun: String get() = if (cloud) "server" else "Mac"
    val your: String get() = "your $noun"
    @get:JvmName("getYourCap") val Your: String get() = "Your $noun"
}
