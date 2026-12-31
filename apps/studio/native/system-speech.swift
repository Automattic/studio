import AVFoundation
import Foundation
import Speech

// The speech model that comes with macOS, which only Swift can use. Voice input runs this program:
//   system-speech status <language>       prints ready, missing or unavailable
//   system-speech install <language>      has macOS download the language
//   system-speech transcribe <language>   reads mono 32-bit float samples at 16 kHz, prints the text
// Without a language it takes the one the person uses in macOS.

struct Failure: Error, CustomStringConvertible {
	let description: String
}

@main
struct SystemSpeech {
	static func main() async {
		do {
			let arguments = CommandLine.arguments
			let language = arguments.count > 2 ? arguments[2] : ""
			switch arguments.count > 1 ? arguments[1] : "" {
			case "status":
				print(await status(language))
			case "install":
				try await install(transcriber(language))
			case "transcribe":
				print(try await transcribe(language, FileHandle.standardInput.readDataToEndOfFile()))
			default:
				throw Failure(description: "Unknown command.")
			}
		} catch {
			FileHandle.standardError.write(Data("\(error)\n".utf8))
			exit(1)
		}
	}

	// "en" becomes the English of the person's own region, where macOS lists one.
	static func locale(_ language: String) async -> Locale? {
		let preferred = Locale.preferredLanguages.map { Locale(identifier: $0) }
		let wanted = Locale(identifier: language)
		let candidates =
			language.isEmpty
			? preferred
			: wanted.region != nil
				? [wanted]
				: preferred.filter { $0.language.languageCode == wanted.language.languageCode } + [wanted]
		for candidate in candidates {
			if let supported = await SpeechTranscriber.supportedLocale(equivalentTo: candidate) {
				return supported
			}
			if language.isEmpty {
				return nil
			}
		}
		return nil
	}

	static func status(_ language: String) async -> String {
		guard SpeechTranscriber.isAvailable, let locale = await locale(language) else {
			return "unavailable"
		}
		let installed = await SpeechTranscriber.installedLocales
		return installed.contains { $0.identifier(.bcp47) == locale.identifier(.bcp47) } ? "ready" : "missing"
	}

	static func transcriber(_ language: String) async throws -> SpeechTranscriber {
		guard SpeechTranscriber.isAvailable, let locale = await locale(language) else {
			throw Failure(description: "macOS has no speech model for this language.")
		}
		return SpeechTranscriber(locale: locale, preset: .transcription)
	}

	// Also needed for a language macOS has already: it reserves the language for this program, which
	// can hold only a few.
	static func install(_ transcriber: SpeechTranscriber) async throws {
		guard await AssetInventory.status(forModules: [transcriber]) != .installed else {
			return
		}
		for reserved in await AssetInventory.reservedLocales {
			await AssetInventory.release(reservedLocale: reserved)
		}
		try await AssetInventory.assetInstallationRequest(supporting: [transcriber])?.downloadAndInstall()
	}

	static func transcribe(_ language: String, _ samples: Data) async throws -> String {
		let transcriber = try await transcriber(language)
		try await install(transcriber)
		guard let target = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [transcriber]) else {
			throw Failure(description: "macOS accepts no audio format.")
		}
		let audio = try convert(samples, to: target)
		let text = Task {
			var text = ""
			for try await result in transcriber.results {
				text += String(result.text.characters)
			}
			return text
		}
		let analyzer = SpeechAnalyzer(modules: [transcriber])
		let input = AsyncStream { continuation in
			continuation.yield(AnalyzerInput(buffer: audio))
			continuation.finish()
		}
		if let end = try await analyzer.analyzeSequence(input) {
			try await analyzer.finalizeAndFinish(through: end)
		} else {
			await analyzer.cancelAndFinishNow()
		}
		return try await text.value
	}

	static func convert(_ samples: Data, to target: AVAudioFormat) throws -> AVAudioPCMBuffer {
		let count = AVAudioFrameCount(samples.count / MemoryLayout<Float>.size)
		guard
			count > 0,
			let source = AVAudioFormat(
				commonFormat: .pcmFormatFloat32, sampleRate: 16_000, channels: 1, interleaved: false),
			let input = AVAudioPCMBuffer(pcmFormat: source, frameCapacity: count),
			let channel = input.floatChannelData?[0],
			let converter = AVAudioConverter(from: source, to: target),
			let output = AVAudioPCMBuffer(
				pcmFormat: target,
				frameCapacity: AVAudioFrameCount(Double(count) * target.sampleRate / source.sampleRate) + 1024)
		else {
			throw Failure(description: "The recording can't be read.")
		}
		input.frameLength = count
		_ = samples.copyBytes(to: UnsafeMutableBufferPointer(start: channel, count: Int(count)))
		var given = false
		var failure: NSError?
		converter.convert(to: output, error: &failure) { _, status in
			status.pointee = given ? .endOfStream : .haveData
			given = true
			return input
		}
		if let failure {
			throw failure
		}
		return output
	}
}
