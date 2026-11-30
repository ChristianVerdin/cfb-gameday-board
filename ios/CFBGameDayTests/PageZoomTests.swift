import XCTest

final class PageZoomTests: XCTestCase {
    func testStepsAreSortedAndBounded() {
        XCTAssertEqual(PageZoom.steps, PageZoom.steps.sorted())
        XCTAssertEqual(PageZoom.minimum, 0.5)
        XCTAssertEqual(PageZoom.maximum, 3.0)
        XCTAssertTrue(PageZoom.steps.contains(1.0))
    }

    func testStepUpAndDown() {
        XCTAssertEqual(PageZoom.stepUp(from: 1.0), 1.15)
        XCTAssertEqual(PageZoom.stepDown(from: 1.0), 0.85)
        XCTAssertEqual(PageZoom.stepUp(from: 1.1), 1.15)      // mid-pinch value between steps
        XCTAssertEqual(PageZoom.stepDown(from: 1.1), 1.0)
        XCTAssertEqual(PageZoom.stepUp(from: 3.0), 3.0)
        XCTAssertEqual(PageZoom.stepDown(from: 0.5), 0.5)
        XCTAssertEqual(PageZoom.stepUp(from: 0.1), 0.5)
        XCTAssertEqual(PageZoom.stepDown(from: 9), 3.0)
    }

    func testClampAndSnap() {
        XCTAssertEqual(PageZoom.clamp(0.1), 0.5)
        XCTAssertEqual(PageZoom.clamp(8), 3.0)
        XCTAssertEqual(PageZoom.clamp(.nan), 1.0)
        XCTAssertEqual(PageZoom.snap(1.07), 1.0)
        XCTAssertEqual(PageZoom.snap(1.09), 1.15)
        XCTAssertEqual(PageZoom.snap(1.6), 1.5)
        XCTAssertEqual(PageZoom.snap(0.2), 0.5)
        XCTAssertEqual(PageZoom.snap(99), 3.0)
        XCTAssertEqual(PageZoom.snap(1.0), 1.0)
    }

    func testEveryStepIsReachableBothWays() {
        var z = PageZoom.minimum
        var seen = [z]
        while PageZoom.stepUp(from: z) != z { z = PageZoom.stepUp(from: z); seen.append(z) }
        XCTAssertEqual(seen, PageZoom.steps)
        while PageZoom.stepDown(from: z) != z { z = PageZoom.stepDown(from: z) }
        XCTAssertEqual(z, PageZoom.minimum)
    }

    func testPersistence() {
        let d = UserDefaults(suiteName: "PageZoomTests")!
        d.removePersistentDomain(forName: "PageZoomTests")
        XCTAssertEqual(PageZoom.load(d), 1.0)
        PageZoom.save(1.5, d)
        XCTAssertEqual(PageZoom.load(d), 1.5)
        PageZoom.save(40, d)
        XCTAssertEqual(PageZoom.load(d), 3.0)
        d.set(0.01, forKey: PageZoom.defaultsKey)
        XCTAssertEqual(PageZoom.load(d), 0.5)
        XCTAssertEqual(PageZoom.percent(1.15), 115)
    }
}
